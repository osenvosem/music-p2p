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

    for (const release of releases) {
      const hash = release.infoHash?.toLowerCase();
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
