import fs from 'fs';
import { getDb, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import { ensureTrackers, addWebRTCTrackers } from './trackers.js';
import { createChild } from '../logger.js';
import { getDownloadsDir } from '../paths.js';

const log = createChild('webtorrent');

// Lazy-loaded WebTorrent v3 (ESM, includes WebRTC via simple-peer)
let WebTorrent: any = null;
let webtorrentError: Error | null = null;
let webtorrentPromise: Promise<void> | null = null;

// Memoize the import promise (not just a loaded flag): the first request starts
// the async import; concurrent requests await the SAME in-flight promise instead
// of seeing "loaded" while WebTorrent is still null and reporting unavailable.
function loadWebTorrent(): Promise<void> {
  if (!webtorrentPromise) {
    webtorrentPromise = (async () => {
      try {
        const mod = await import('webtorrent');
        WebTorrent = mod.default || mod;
      } catch (e) {
        webtorrentError = e instanceof Error ? e : new Error(String(e));
        log.warn({ err: webtorrentError.message }, 'Failed to load');
      }
    })();
  }
  return webtorrentPromise;
}

// Global WebTorrent client (Node.js, TCP/UDP + WebRTC via simple-peer)
let client: any = null;

// Active torrents: hash -> torrent object
const activeTorrents = new Map<string, any>();

// Download directory
const DOWNLOAD_DIR = getDownloadsDir();

async function getClient(): Promise<any> {
  await loadWebTorrent();
  if (webtorrentError) {
    throw new Error('WebTorrent unavailable: ' + webtorrentError.message);
  }
  if (!client) {
    if (!fs.existsSync(DOWNLOAD_DIR)) {
      fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
    }
    // Explicit path so downloaded media lands in the app-data downloads dir
    // instead of WebTorrent's default (os.tmpdir()/webtorrent).
    client = new WebTorrent({ maxConns: 100, path: DOWNLOAD_DIR });
    client.on('error', (err: Error) => log.error({ err: err.message }, 'client error'));
  }
  return client;
}

interface TorrentStatus {
  infoHash: string;
  name: string;
  progress: number;
  downloaded: number;
  length: number;
  numPeers: number;
  downloadSpeed: number;
  files: { name: string; length: number; progress: number }[];
}

function getTorrentStatus(hash: string): TorrentStatus | null {
  const torrent = activeTorrents.get(hash.toLowerCase());
  if (!torrent) return null;
  return {
    infoHash: torrent.infoHash,
    name: torrent.name,
    progress: torrent.progress,
    downloaded: torrent.downloaded,
    length: torrent.length,
    numPeers: torrent.numPeers,
    downloadSpeed: torrent.downloadSpeed,
    files: torrent.files.map((f: any) => ({
      name: f.name,
      length: f.length,
      progress: f.progress || 0,
    })),
  };
}

async function addTorrent(magnetUri: string): Promise<void> {
  const c = await getClient(); // throws if webtorrent unavailable
  const hash = magnetUri.match(/btih:([^&]+)/)?.[1]?.toLowerCase() || '';
  if (activeTorrents.has(hash)) return;
  // Also check WebTorrent's internal torrent list
  if ((c as any).torrents?.some((t: any) => t.infoHash?.toLowerCase() === hash)) return;

  // Try to get .torrent file from DB (instant metadata, no peer fetch needed)
  const torrentFileBuffer = await getTorrentFileBuffer(hash);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (!activeTorrents.has(hash)) {
        reject(new Error('Failed to fetch torrent metadata'));
      }
    }, 300000);

    try {
      if (torrentFileBuffer) {
        // Use .torrent file for instant seeding (no metadata fetch from peers)
        c.add(torrentFileBuffer, (torrent: any) => {
          clearTimeout(timeout);
          activeTorrents.set(hash, torrent);
          log.info({ hash, name: torrent.name, peers: torrent.numPeers, size: formatBytes(torrent.length) }, 'Added (file)');
          resolve();
          torrent.on('done', () => log.info({ hash, name: torrent.name }, 'Done'));
          torrent.on('error', (err: Error) => {
            log.error({ hash, err: err.message }, 'error');
            clearTimeout(timeout);
            reject(err);
          });
        });
      } else {
        // Fall back to magnet URI (slow metadata fetch from peers)
        const fullMagnet = ensureTrackers(magnetUri);
        log.info({ hash, magnet: fullMagnet.substring(0, 120) }, 'Adding magnet');
        const torrent = c.add(fullMagnet);
        torrent.on('metadata', () => {
          clearTimeout(timeout);
          activeTorrents.set(hash, torrent);
          log.info({ hash, name: torrent.name, peers: torrent.numPeers, size: formatBytes(torrent.length) }, 'Added (magnet)');
          resolve();
          torrent.on('done', () => log.info({ hash, name: torrent.name }, 'Done'));
          // Cache .torrent file for instant seeding next time
          try {
            const torrentFile = torrent.torrentFile;
            if (torrentFile) {
              const db = getDb();
              db.update(schema.torrents).set({
                torrentFile: Buffer.from(torrentFile).toString('base64'),
              }).where(eq(schema.torrents.hash, hash)).run();
              log.info({ hash, bytes: torrentFile.length }, 'Cached .torrent file');
            }
          } catch (e) {
            log.warn({ hash, err: (e as Error).message }, 'Failed to cache .torrent file');
          }
        });
        torrent.on('warning', (err: Error) => log.warn({ hash, err: err.message }, 'warning'));
        torrent.on('error', (err: Error) => {
          log.error({ hash, err: err.message }, 'error');
          clearTimeout(timeout);
          reject(err);
        });
        torrent.on('peer', (peer: string) => log.debug({ hash, peer }, 'peer connected'));
      }
    } catch (e) {
      clearTimeout(timeout);
      reject(e);
    }
  });
}

// Get .torrent file as Buffer from DB cache
async function getTorrentFileBuffer(hash: string): Promise<Buffer | null> {
  const db = getDb();
  const torrent = db.select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
  return decodeCachedTorrentFile(torrent?.torrentFile);
}

// Decode a base64 .torrent file stored in the DB. Returns null when the value
// is missing or corrupt so callers fall back to magnet-based metadata fetching.
// A bencoded .torrent always starts with 'd' (0x64); reject anything else —
// e.g. legacy Uint8Array.toString() output ("100,56,58,...") — instead of
// seeding a garbage buffer.
export function decodeCachedTorrentFile(value: string | null | undefined): Buffer | null {
  if (!value) return null;
  try {
    const buf = Buffer.from(value, 'base64');
    if (buf.length < 10 || buf[0] !== 0x64) return null;
    return buf;
  } catch {
    return null;
  }
}

// Dead WebRTC trackers stripped from torrent announce lists before the cached
// .torrent file is handed to the client, so the browser doesn't try to connect
// to them (spamming console errors on every torrent). tracker.btorrent.xyz is
// down (Cloudflare 525/301) and was removed from the tracker list; cached
// .torrent files baked before that removal still carry it in announce-list.
const DEAD_WEBRTC_TRACKERS = new Set(['wss://tracker.btorrent.xyz']);

function isDeadTracker(url: unknown): boolean {
  if (typeof url !== 'string') return false;
  return DEAD_WEBRTC_TRACKERS.has(url.replace(/\/+$/, '').toLowerCase());
}

// Returns a base64 .torrent file with dead trackers filtered out of the
// announce/announce-list. Falls back to the original value when parsing or
// re-encoding fails, so a sanitization hiccup never breaks playback.
export async function sanitizeTorrentFile(value: string | null | undefined): Promise<string | null> {
  const buf = decodeCachedTorrentFile(value);
  if (!buf) return value ?? null;
  try {
    const mod = (await import('parse-torrent')) as unknown as {
      default: unknown;
      toTorrentFile: (t: unknown) => Uint8Array;
    };
    // parse-torrent ships CJS; interop differs between the Node runtime (named
    // export + default) and bundlers (top-level named export). Accept both.
    const parseTorrent = (mod as unknown as { default: (t: unknown) => { announce?: string[] } }).default;
    const encode = mod.toTorrentFile || (parseTorrent as unknown as { toTorrentFile?: (t: unknown) => Uint8Array }).toTorrentFile;
    if (typeof parseTorrent !== 'function' || typeof encode !== 'function') return value ?? null;

    const parsed = await parseTorrent(buf);
    if (!parsed || !Array.isArray(parsed.announce)) return value ?? null;
    const filtered = parsed.announce.filter((u) => !isDeadTracker(u));
    if (filtered.length === parsed.announce.length) return value ?? null; // nothing to strip
    const reencoded = encode({
      ...parsed,
      announce: filtered,
    });
    return Buffer.from(reencoded).toString('base64');
  } catch {
    return value ?? null;
  }
}

function getActiveHashes(): string[] {
  return [...activeTorrents.keys()];
}

async function isAvailable(): Promise<boolean> {
  await loadWebTorrent();
  return WebTorrent !== null && webtorrentError === null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return (bytes / (1024 * 1024 * 1024 * 1024)).toFixed(1) + ' GB';
}

function getActiveTorrentFiles(hash: string): { path: string; size: number; index: number }[] | null {
  const torrent = activeTorrents.get(hash.toLowerCase());
  if (!torrent) return null;
  return torrent.files.map((f: any, i: number) => ({
    path: f.name,
    size: f.length,
    index: i,
  }));
}

function setFilePriority(hash: string, fileIndex: number): void {
  const torrent = activeTorrents.get(hash.toLowerCase());
  if (!torrent || !torrent.files || !torrent.files[fileIndex]) return;
  for (let i = 0; i < torrent.files.length; i++) {
    torrent.files[i].select(i === fileIndex ? 1 : 0);
  }
}

function preloadFiles(hash: string, priorityFileIndex?: number): void {
  const torrent = activeTorrents.get(hash.toLowerCase());
  if (!torrent || !torrent.files || !torrent.pieceLength) return;

  // Drop the default whole-torrent selection so we only fetch what we preload.
  torrent.deselect(0, torrent.pieces.length - 1);

  const pieceLength = torrent.pieceLength;
  const audioFiles = torrent.files.filter((f: any) =>
    f.name.toLowerCase().endsWith('.mp3') || f.name.toLowerCase().endsWith('.flac')
  );

  for (const file of audioFiles) {
    if (file.index === priorityFileIndex) {
      // Prioritize the clicked track: select the whole file at high priority.
      file.select(2);
      continue;
    }
    // Preload the first 5% of each remaining track so switching songs is fast.
    const startPiece = file._startPiece;
    const endByte = file.offset + file.length * 0.05;
    const endPiece = Math.min(file._endPiece, Math.floor(endByte / pieceLength));
    torrent.select(startPiece, endPiece, 1);
  }
}

export { addTorrent, getTorrentStatus, getActiveHashes, isAvailable, getActiveTorrentFiles, addWebRTCTrackers, getClient, setFilePriority, preloadFiles };
export type { TorrentStatus };
