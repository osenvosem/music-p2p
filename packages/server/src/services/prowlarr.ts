import axios from 'axios';
import parseTorrent from 'parse-torrent';
import { eq } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import type { TorrentResult } from '@music-p2p/shared';
import { formatScore } from './matching.js';
import { WEBRTC_TRACKERS, TCP_TRACKERS } from './trackers.js';
import { createChild } from '../logger.js';
import { assertSafeHttpUrl } from './ssrf.js';
import { getProwlarrUrl } from '../config.js';

const log = createChild('prowlarr');

const PROWLARR_URL = getProwlarrUrl();
const PROWLARR_API_KEY = process.env.PROWLARR_API_KEY || '';

// How many suitable search results get their infoHash extracted from the
// indexer's download URL (a 301 redirect to a magnet). Caching several
// candidates lets playback fall back to a reachable swarm when the top-seeded
// torrent's swarm is dead.
const CANDIDATE_LIMIT = 5;

// Prowlarr's download endpoint lives on the Prowlarr host itself (a private LAN
// IP in the common deployment). The SSRF guard blocks private hosts by default,
// but this host is admin-configured and trusted — allowlist it so .torrent
// downloads work, while third-party download URLs stay guarded.
const PROWLARR_ALLOWED_HOST = new Set([new URL(PROWLARR_URL).hostname.toLowerCase()]);

const api = axios.create({
  baseURL: PROWLARR_URL,
  timeout: 30000,
  headers: { 'X-Api-Key': PROWLARR_API_KEY },
});

// In-flight search deduplication: concurrent requests for the same query share
// a single Prowlarr request (the album page preload and a track play often fire
// for the same album at the same time). Without this, each request hammers
// Prowlarr independently and the slower one can time out and 404.
const inflightSearches = new Map<string, Promise<TorrentResult[]>>();

function searchKey(query: string, limit: number, minSeeders: number): string {
  return `${query}\u0000${limit}\u0000${minSeeders}`;
}

interface ProwlarrRelease {
  title: string;
  size: number;
  seeders: number | null;
  leechers: number | null;
  infoHash: string;
  magnetUrl: string | null;
  downloadUrl: string | null;
  indexer: string | null;
  categories: { id: number; name: string | null }[];
  files: number | null;
  guid: string;
}

// Negative-list audio suitability: reject titles that advertise a lossless
// container, DVD/live recording, film soundtrack, or hi-res format. Indexers
// tag bitrate inconsistently (truncated titles, "320Kbps" variants, no marker
// at all), so requiring an explicit "320/mp3/V0/V2" marker drops legitimate
// MP3 releases (e.g. "The Power to Believe 320Kbps DrBN" categorized as Other).
export function isSuitableAudioTitle(name: string): boolean {
  if (/\b(flac|alac|ape|wav|wavpack|aiff|dsd|lossless|dvd|live)\b/i.test(name)) return false;
  if (/\b(film|documentary|soundtrack)\b/i.test(name)) return false;
  if (/\b(TR24|DVDA|BR|blu.?ray|atmos|hi.?res|24.?bit|24.?96|24.?192)\b/i.test(name)) return false;
  return true;
}

export function isLive(title: string): boolean {
  return /[\s(][Ll]ive[\s)]/.test(title);
}

export function detectScope(title: string): 'album' | 'discography' | 'single' {
  const lower = title.toLowerCase();
  if (lower.includes('discography') || lower.includes('complete') || lower.includes('box set') || lower.includes('greatest hits')) {
    return 'discography';
  }
  if (lower.includes('single') || lower.includes('ep ')) {
    return 'single';
  }
  return 'album';
}

function extractArtist(title: string): string | null {
  const match = title.match(/^([^(-]+?)\s*[-–]\s*/);
  return match ? match[1].trim() : null;
}

function isAudioCategory(categories: { id: number }[]): boolean {
  // Audio (3000-3999) plus Prowlarr's top-level "Other" (8000): many audio
  // indexers map releases to Other instead of an audio subcategory, so a
  // strict 3000-3999 check silently drops legitimate MP3 results. The title
  // negative-list is the real format gate; category only needs to be broad.
  return categories.some((c) => (c.id >= 3000 && c.id < 4000) || c.id === 8000);
}

// Download .torrent file from Prowlarr, extract infoHash, cache as base64 in DB
// Returns the infoHash (hex) and .torrent buffer if available. `magnetUri` is
// the indexer's original magnet (with its trackers) when the download URL
// redirected to one — used to keep the swarm reachable at playback.
// If indexer only provides magnet URI, extracts hash from magnet and returns no buffer
export async function downloadAndCacheTorrentFile(downloadUrl: string): Promise<{ hash: string; buffer: Buffer | null; magnetUri?: string } | null> {
  // Walk redirects manually: follow-redirects throws on non-http(s) Location
  // (e.g. "Unsupported protocol magnet:") without exposing the response, so the
  // magnet redirect never got handled. maxRedirects: 0 keeps the 3xx response
  // so we can read the Location header ourselves.
  let current = downloadUrl;
  let seen = 0;
  try {
    while (seen++ < 5) {
      try {
        await assertSafeHttpUrl(current, PROWLARR_ALLOWED_HOST);
      } catch (e) {
        log.warn({ url: current, err: (e as Error).message }, 'Blocked unsafe download URL');
        return null;
      }
      const resp = await axios.get(current, {
        responseType: 'arraybuffer',
        timeout: 60000,
        maxRedirects: 0,
        validateStatus: (status) => status < 400,
        headers: { 'User-Agent': 'MusicP2P/1.0' },
      });

      const location: string | undefined = resp.headers.location;
      if (location && resp.status >= 300 && resp.status < 400) {
        if (location.startsWith('magnet:')) {
          const hash = extractHashFromMagnet(location);
          if (hash) {
            log.info({ hash }, 'Extracted hash from magnet redirect');
            // Preserve the full magnet URI — the indexer's redirect carries its
            // own trackers, and a bare `magnet:?xt=...` rebuilt later has none,
            // leaving the swarm unreachable at playback time.
            const magnetUri = location.includes('&tr=') ? location : undefined;
            return { hash, buffer: null, ...(magnetUri ? { magnetUri } : {}) };
          }
          log.warn('Magnet redirect had no extractable infoHash');
          return null;
        }
        current = location;
        continue;
      }

      const buffer = Buffer.from(resp.data);
      // Verify it's a valid .torrent file (starts with 'd' = 0x64 for bencode)
      if (buffer.length < 10 || buffer[0] !== 0x64) {
        log.warn('Invalid .torrent file (not bencode)');
        return null;
      }
      // Extract infoHash: parse bencode to find info dict, then SHA-1 hash it
      const hash = await extractInfoHash(buffer);
      if (!hash) {
        log.warn('Could not extract infoHash from .torrent file');
        return null;
      }
      return { hash, buffer };
    }
    log.warn('Too many redirects downloading .torrent file');
    return null;
  } catch (e: any) {
    log.warn({ err: e?.message || String(e) }, 'Failed to download .torrent file');
    return null;
  }
}

// Extract infoHash from magnet URI
function extractHashFromMagnet(magnetUri: string): string | null {
  const match = magnetUri.match(/xt=urn:btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/);
  if (!match) return null;
  const hash = match[1];
  // If base32, convert to hex (simplified: only handle hex)
  if (hash.length === 40) return hash.toLowerCase();
  // Base32 hash - skip for now (would need conversion)
  return null;
}

// Extract SHA-1 infoHash from .torrent file (bencode format)
async function extractInfoHash(torrentBuffer: Buffer): Promise<string | null> {
  try {
    const parsed = await parseTorrent(torrentBuffer);
    return typeof parsed.infoHash === 'string' ? parsed.infoHash.toLowerCase() : null;
  } catch (e) {
    log.warn({ err: (e as Error).message }, 'Error extracting infoHash');
    return null;
  }
}

export async function cacheTorrentFileForHash(hash: string): Promise<void> {
  const db = getDb();
  const row = db.select().from(schema.torrents).where(eq(schema.torrents.hash, hash.toLowerCase())).get();
  if (!row) return;
  if (row.torrentFile) return;
  if (!row.downloadUrl) return;
  const data = await downloadAndCacheTorrentFile(row.downloadUrl);
  if (data?.buffer && data.hash === hash.toLowerCase()) {
    db.update(schema.torrents).set({ torrentFile: data.buffer.toString('base64') })
      .where(eq(schema.torrents.hash, hash.toLowerCase())).run();
    log.info({ hash, bytes: data.buffer.length }, 'Backfilled cached .torrent file');
  }
}

export async function searchTorrents(
  query: string,
  options: { limit?: number; minSeeders?: number } = {}
): Promise<TorrentResult[]> {
  const { limit = 50, minSeeders = 1 } = options;
  const key = searchKey(query, limit, minSeeders);

  const existing = inflightSearches.get(key);
  if (existing) return existing;

  const promise = doSearch(query, limit, minSeeders).finally(() => {
    inflightSearches.delete(key);
  });
  inflightSearches.set(key, promise);
  return promise;
}

async function doSearch(
  query: string,
  limit: number,
  minSeeders: number
): Promise<TorrentResult[]> {
  try {
    const response = await api.get<ProwlarrRelease[]>('/api/v1/search', {
      params: { query, type: 'search', limit, categories: [3000] },
    });

    const releases = response.data
      .filter((r) => r.seeders !== null && r.seeders >= minSeeders)
      .filter((r) => isAudioCategory(r.categories))
      .filter((r) => isSuitableAudioTitle(r.title))
      .sort((a, b) => {
        // Prefer mp3 320 torrents over others (format score tiebreaker)
        const fmtA = formatScore(a.title);
        const fmtB = formatScore(b.title);
        if (fmtA !== fmtB) return fmtB - fmtA;
        return (b.seeders ?? 0) - (a.seeders ?? 0);
      });

    const results: TorrentResult[] = [];
    const db = getDb();

    // Pre-download .torrent files for the top few candidates lacking an
    // infoHash in parallel (sequential awaits here could block the request for
    // up to CANDIDATE_LIMIT × 60s). Results are consumed in the loop below.
    const needsDownload: Array<{ idx: number; url: string }> = [];
    for (const [idx, release] of releases.slice(0, CANDIDATE_LIMIT).entries()) {
      if (release.infoHash) continue;
      const downloadLink = release.downloadUrl || release.magnetUrl;
      if (!downloadLink || downloadLink.startsWith('magnet:')) continue;
      needsDownload.push({ idx, url: downloadLink });
    }
    const downloadResults = await Promise.all(
      needsDownload.map((n) => downloadAndCacheTorrentFile(n.url))
    );
    const torrentDataByIndex = new Map<number, Awaited<ReturnType<typeof downloadAndCacheTorrentFile>>>();
    needsDownload.forEach((n, i) => torrentDataByIndex.set(n.idx, downloadResults[i]));

    for (const [idx, release] of releases.entries()) {
      let hash = release.infoHash?.toLowerCase();
      const downloadLink = release.downloadUrl || release.magnetUrl;
      const downloadUrl =
        release.downloadUrl && !release.downloadUrl.startsWith('magnet:')
          ? release.downloadUrl
          : null;

      // If no infoHash from indexer, download .torrent file to extract it.
      // Extract for the top few candidates (not just idx 0) so a dead top
      // swarm can fall back to a reachable alternate during playback.
      if (!hash && downloadLink && !downloadLink.startsWith('magnet:') && idx < CANDIDATE_LIMIT) {
        const torrentData = torrentDataByIndex.get(idx);
        if (torrentData) {
          hash = torrentData.hash.toLowerCase();
          const existing = db.select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
          if (existing) {
            db.update(schema.torrents).set({
              seeders: release.seeders ?? 0,
              leechers: release.leechers ?? 0,
              torrentFile: torrentData.buffer ? torrentData.buffer.toString('base64') : existing.torrentFile,
              downloadUrl: downloadUrl ?? existing.downloadUrl,
            }).where(eq(schema.torrents.hash, hash)).run();
          } else {
            // Cache .torrent file in DB for instant seeding
            db.insert(schema.torrents).values({
              hash,
              name: release.title,
              size: release.size,
              seeders: release.seeders ?? 0,
              leechers: release.leechers ?? 0,
              scope: detectScope(release.title),
              filesList: JSON.stringify([{ path: release.title.replace(/\[.*?\]/g, '').trim() + '.mp3', size: release.size, index: 0 }]),
              magnetUri: torrentData.magnetUri || `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(release.title)}`,
              torrentFile: torrentData.buffer ? torrentData.buffer.toString('base64') : null,
              artistName: extractArtist(release.title) || null,
              downloadUrl,
            }).run();
          }
          results.push({
            hash,
            name: release.title,
            size: release.size,
            seeders: release.seeders ?? 0,
            leechers: release.leechers ?? 0,
            contentType: 'audio',
            files: [{ path: release.title.replace(/\[.*?\]/g, '').trim() + '.mp3', size: release.size, index: 0 }],
            magnetUri: torrentData.magnetUri || `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(release.title)}`,
          });
        }
        continue;
      }

      if (!hash) continue;

      const trackers = [...WEBRTC_TRACKERS, ...TCP_TRACKERS].join('&tr=');
      // Use Prowlarr's magnet URL only if it's a proper magnet link
      const magnetUri = (release.magnetUrl?.startsWith('magnet:') ? release.magnetUrl : null)
        || `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(release.title)}&tr=${trackers}`;

      const fileName = release.title.replace(/\[.*?\]/g, '').trim() + '.mp3';
      const filesData = [{ path: fileName, size: release.size, index: 0 }];
      const existing = db.select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
      if (existing) {
        db.update(schema.torrents).set({
          name: release.title,
          size: release.size,
          seeders: release.seeders ?? 0,
          leechers: release.leechers ?? 0,
          downloadUrl: downloadUrl ?? existing.downloadUrl,
        }).where(eq(schema.torrents.hash, hash)).run();
      } else {
        db.insert(schema.torrents).values({
          hash,
          name: release.title,
          size: release.size,
          seeders: release.seeders ?? 0,
          leechers: release.leechers ?? 0,
          scope: detectScope(release.title),
          filesList: JSON.stringify(filesData),
          magnetUri,
          artistName: extractArtist(release.title) || null,
          downloadUrl,
        }).run();
      }

      // Download .torrent file for best result (instant seeding) — don't wait for it
      if (idx === 0 && !torrentDataByIndex.has(0) && downloadLink && !downloadLink.startsWith('magnet:') && !existing?.torrentFile) {
        downloadAndCacheTorrentFile(downloadLink).then((data) => {
          if (data?.buffer) {
            db.update(schema.torrents).set({
              torrentFile: data.buffer.toString('base64'),
            }).where(eq(schema.torrents.hash, hash)).run();
              log.info({ hash, bytes: data.buffer.length }, 'Cached .torrent file');
            }
          }).catch(() => {});
      }

      results.push({
        hash,
        name: release.title,
        size: release.size,
        seeders: release.seeders ?? 0,
        leechers: release.leechers ?? 0,
        contentType: 'audio',
        files: [{ path: fileName, size: release.size, index: 0 }],
        magnetUri,
      });
    }

    return results;
  } catch (error) {
    log.error({ err: (error as Error).message }, 'Prowlarr search error');
    return [];
  }
}
