import crypto from 'crypto';
import axios from 'axios';
import { eq } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import type { TorrentResult } from '@music-p2p/shared';

const PROWLARR_URL = process.env.PROWLARR_URL || 'http://192.168.8.100:9696';
const PROWLARR_API_KEY = process.env.PROWLARR_API_KEY || '';

const api = axios.create({
  baseURL: PROWLARR_URL,
  timeout: 30000,
  headers: { 'X-Api-Key': PROWLARR_API_KEY },
});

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

function isMp3320(name: string): boolean {
  const lower = name.toLowerCase();
  const hasMp3 = lower.includes('mp3');
  const has320 = lower.includes('320') || lower.includes('320kbps');
  const hasVbr = lower.includes('v0') || lower.includes('v2');
  return hasMp3 && (has320 || hasVbr);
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
  return categories.some((c) => c.id >= 3000 && c.id < 4000);
}

// Download .torrent file from Prowlarr, extract infoHash, cache as base64 in DB
// Returns the infoHash (hex) and .torrent buffer if available
// If indexer only provides magnet URI, extracts hash from magnet and returns no buffer
async function downloadAndCacheTorrentFile(downloadUrl: string): Promise<{ hash: string; buffer: Buffer | null } | null> {
  try {
    const resp = await axios.get(downloadUrl, {
      responseType: 'arraybuffer',
      timeout: 15000,
      maxRedirects: 5,
      headers: { 'User-Agent': 'MusicP2P/1.0' },
    });
    const buffer = Buffer.from(resp.data);
    // Verify it's a valid .torrent file (starts with 'd' = 0x64 for bencode)
    if (buffer.length < 10 || buffer[0] !== 0x64) {
      console.warn('[prowlarr] Invalid .torrent file (not bencode)');
      return null;
    }
    // Extract infoHash: parse bencode to find info dict, then SHA-1 hash it
    const hash = extractInfoHash(buffer);
    if (!hash) {
      console.warn('[prowlarr] Could not extract infoHash from .torrent file');
      return null;
    }
    return { hash, buffer };
  } catch (e: any) {
    // If redirect to magnet URI, extract hash from the redirect
    const location = e?.response?.headers?.location;
    if (typeof location === 'string' && location.startsWith('magnet:')) {
      const hash = extractHashFromMagnet(location);
      if (hash) {
        console.log(`[prowlarr] Extracted hash from magnet redirect: ${hash}`);
        return { hash, buffer: null };
      }
    }
    console.warn('[prowlarr] Failed to download .torrent file:', e?.message || String(e));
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
function extractInfoHash(torrentBuffer: Buffer): string | null {
  try {
    // Parse bencode dict to find 'info' key
    const decoded = torrentBuffer.toString('latin1');
    const infoMatch = decoded.match(/d9:info(d[^e]*e)/);
    if (!infoMatch) return null;

    // Create proper binary buffer for info dict
    const infoStart = torrentBuffer.indexOf('9:info');
    if (infoStart === -1) return null;

    // Find the info dict boundaries by counting nesting
    let depth = 0;
    let infoEnd = -1;
    let inString = false;
    let stringEnd = -1;

    for (let i = infoStart + 6; i < torrentBuffer.length; i++) {
      if (inString) {
        if (i === stringEnd) inString = false;
        continue;
      }

      const char = torrentBuffer[i];
      if (char === 0x64) { // 'd'
        depth++;
      } else if (char === 0x69) { // 'i' - integer start
        // skip to 'e'
        const ePos = torrentBuffer.indexOf(0x6e, i + 1);
        if (ePos > 0) i = ePos;
      } else if (char === 0x6c) { // 'l' - list
        depth++;
      } else if (char === 0x6e) { // 'e'
        depth--;
        if (depth === 0) {
          infoEnd = i;
          break;
        }
      } else if (char >= 0x30 && char <= 0x39) { // digit - string length prefix
        const colonPos = torrentBuffer.indexOf(0x3a, i);
        if (colonPos > i) {
          const strLen = parseInt(torrentBuffer.slice(i, colonPos).toString());
          stringEnd = colonPos + 1 + strLen;
          inString = true;
          i = colonPos;
        }
      }
    }

    if (infoEnd === -1) return null;

    // Extract info dict: from '9:info' to end
    const infoDict = torrentBuffer.slice(infoStart, infoEnd + 1);

    // SHA-1 hash
    const hash = crypto.createHash('sha1').update(infoDict).digest('hex');
    return hash;
  } catch (e) {
    console.warn('[prowlarr] Error extracting infoHash:', (e as Error).message);
    return null;
  }
}

export async function searchTorrents(
  query: string,
  options: { limit?: number; minSeeders?: number } = {}
): Promise<TorrentResult[]> {
  const { limit = 50, minSeeders = 1 } = options;

  try {
    const response = await api.get<ProwlarrRelease[]>('/api/v1/search', {
      params: { query, type: 'search', limit, categories: [3000, 3010] },
    });

    const releases = response.data
      .filter((r) => r.seeders !== null && r.seeders >= minSeeders)
      .filter((r) => isAudioCategory(r.categories))
      .filter((r) => isMp3320(r.title))
      .sort((a, b) => (b.seeders ?? 0) - (a.seeders ?? 0));

    const results: TorrentResult[] = [];
    const db = getDb();

    for (const [idx, release] of releases.entries()) {
      let hash = release.infoHash?.toLowerCase();
      const downloadLink = release.downloadUrl || release.magnetUrl;

      // If no infoHash from indexer, download .torrent file to extract it
      if (!hash && downloadLink && !downloadLink.startsWith('magnet:') && idx === 0) {
        const torrentData = await downloadAndCacheTorrentFile(downloadLink);
        if (torrentData) {
          hash = torrentData.hash.toLowerCase();
          // Cache .torrent file in DB for instant seeding
          db.insert(schema.torrents).values({
            hash,
            name: release.title,
            size: release.size,
            seeders: release.seeders ?? 0,
            leechers: release.leechers ?? 0,
            scope: detectScope(release.title),
            filesList: JSON.stringify([{ path: release.title.replace(/\[.*?\]/g, '').trim() + '.mp3', size: release.size, index: 0 }]),
            magnetUri: `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(release.title)}`,
            torrentFile: torrentData.buffer ? torrentData.buffer.toString('base64') : null,
            artistName: extractArtist(release.title) || null,
          }).run();
          results.push({
            hash,
            name: release.title,
            size: release.size,
            seeders: release.seeders ?? 0,
            leechers: release.leechers ?? 0,
            contentType: 'audio',
            files: [{ path: release.title.replace(/\[.*?\]/g, '').trim() + '.mp3', size: release.size, index: 0 }],
            magnetUri: `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(release.title)}`,
          });
        }
        continue;
      }

      if (!hash) continue;

      const trackers = [
        'wss%3A%2F%2Ftracker.openwebtorrent.com',
        'wss%3A%2F%2Ftracker.opentrackr.org%3A443%2Fannounce',
        'udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce',
        'udp%3A%2F%2Fexodus.desync.com%3A8389',
        'udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce',
      ].join('&tr=');
      // Use Prowlarr's magnet URL only if it's a proper magnet link
      const magnetUri = (release.magnetUrl?.startsWith('magnet:') ? release.magnetUrl : null)
        || `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(release.title)}&tr=${trackers}`;

      const fileName = release.title.replace(/\[.*?\]/g, '').trim() + '.mp3';
      const filesData = [{ path: fileName, size: release.size, index: 0 }];
      const existing = db.select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
      if (!existing) {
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
        }).run();
      }

      // Download .torrent file for best result (instant seeding) — don't wait for it
      if (idx === 0 && downloadLink && !downloadLink.startsWith('magnet:') && !existing?.torrentFile) {
        downloadAndCacheTorrentFile(downloadLink).then((data) => {
          if (data?.buffer) {
            db.update(schema.torrents).set({
              torrentFile: data.buffer.toString('base64'),
            }).where(eq(schema.torrents.hash, hash)).run();
            console.log(`[prowlarr] Cached .torrent file for ${hash} (${data.buffer.length} bytes)`);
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
    console.error('Prowlarr search error:', error);
    return [];
  }
}
