import fs from 'fs';
import path from 'path';
import { getDb, schema } from '../db/index.js';
import { eq } from 'drizzle-orm';
import { ensureTrackers, addWebRTCTrackers } from './trackers.js';

// Lazy-loaded WebTorrent v3 (ESM, includes WebRTC via simple-peer)
let WebTorrent: any = null;
let webtorrentError: Error | null = null;
let webtorrentLoaded = false;

async function loadWebTorrent() {
  if (webtorrentLoaded) return;
  webtorrentLoaded = true;
  try {
    const mod = await import('webtorrent');
    WebTorrent = mod.default || mod;
  } catch (e) {
    webtorrentError = e instanceof Error ? e : new Error(String(e));
    console.warn('[webtorrent] Failed to load:', webtorrentError.message);
  }
}

// Global WebTorrent client (Node.js, TCP/UDP + WebRTC via simple-peer)
let client: any = null;

// Active torrents: hash -> torrent object
const activeTorrents = new Map<string, any>();

// Download directory
const DOWNLOAD_DIR = path.join(process.cwd(), 'downloads');

async function getClient(): Promise<any> {
  await loadWebTorrent();
  if (webtorrentError) {
    throw new Error('WebTorrent unavailable: ' + webtorrentError.message);
  }
  if (!client) {
    client = new WebTorrent({ maxConns: 100 });
    if (!fs.existsSync(DOWNLOAD_DIR)) {
      fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });
    }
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
          console.log(`[webtorrent] Added (file): ${torrent.name} | Peers: ${torrent.numPeers} | Size: ${formatBytes(torrent.length)}`);
          resolve();
          torrent.on('done', () => console.log(`[webtorrent] Done: ${torrent.name}`));
        });
      } else {
        // Fall back to magnet URI (slow metadata fetch from peers)
        const fullMagnet = ensureTrackers(magnetUri);
        console.log(`[webtorrent] Adding magnet: ${fullMagnet.substring(0, 120)}...`);
        const torrent = c.add(fullMagnet);
        torrent.on('metadata', () => {
          clearTimeout(timeout);
          activeTorrents.set(hash, torrent);
          console.log(`[webtorrent] Added (magnet): ${torrent.name} | Peers: ${torrent.numPeers} | Size: ${formatBytes(torrent.length)}`);
          resolve();
          torrent.on('done', () => console.log(`[webtorrent] Done: ${torrent.name}`));
          // Cache .torrent file for instant seeding next time
          try {
            const torrentFile = torrent.torrentFile;
            if (torrentFile) {
              const db = getDb();
              db.update(schema.torrents).set({
                torrentFile: torrentFile.toString('base64'),
              }).where(eq(schema.torrents.hash, hash)).run();
              console.log(`[webtorrent] Cached .torrent file: ${hash} (${torrentFile.length} bytes)`);
            }
          } catch (e) {
            console.warn(`[webtorrent] Failed to cache .torrent file:`, (e as Error).message);
          }
        });
        torrent.on('warning', (err: Error) => console.warn(`[webtorrent] warning:`, err.message));
        torrent.on('error', (err: Error) => {
          console.error(`[webtorrent] error:`, err.message);
          clearTimeout(timeout);
          reject(err);
        });
        torrent.on('peer', (peer: string) => console.log(`[webtorrent] peer connected: ${peer}`));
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
  if (!torrent?.torrentFile) return null;
  try {
    return Buffer.from(torrent.torrentFile, 'base64');
  } catch {
    return null;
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
