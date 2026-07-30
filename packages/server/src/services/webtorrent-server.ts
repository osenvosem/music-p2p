import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';

// Lazy-loaded WebTorrent (ESM, may fail if native WebRTC module can't build)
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

// Global WebTorrent client (Node.js, TCP/UDP)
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

  const fullMagnet = ensureTrackers(magnetUri);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      if (!activeTorrents.has(hash)) {
        reject(new Error('Failed to fetch torrent metadata'));
      }
    }, 60000);

    c.add(fullMagnet, (torrent: any) => {
      clearTimeout(timeout);
      activeTorrents.set(hash, torrent);
      console.log(`[webtorrent] Added: ${torrent.name} | Peers: ${torrent.numPeers} | Size: ${formatBytes(torrent.length)}`);
      resolve();

      torrent.on('done', () => {
        console.log(`[webtorrent] Done: ${torrent.name}`);
      });
    });
  });
}

function ensureTrackers(magnetUri: string): string {
  // Strip wss:// trackers (browser-only) and rebuild with TCP/UDP trackers
  const trackers = [
    'udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce',
    'udp%3A%2F%2Fexodus.desync.com%3A8389',
    'udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce',
    'udp%3A%2F%2Ftracker.leechers-paradise.org%3A6969',
    'udp%3A%2F%2Ftracker.coppersurfer.tk%3A6969',
    'udp%3A%2F%2Ftracker.openbittorrent.com%3A6969',
    'udp%3A%2F%2Fopen.demonii.com%3A1337',
  ];
  // Remove existing trackers from magnet URI
  const base = magnetUri.replace(/&tr=[^&]*/g, '');
  return `${base}&tr=${trackers.join('&tr=')}`;
}

function getFileStream(hash: string, fileIndex: number): Readable | null {
  const torrent = activeTorrents.get(hash.toLowerCase());
  if (!torrent) return null;
  const file = torrent.files?.[fileIndex];
  if (!file) return null;
  return file.createReadStream();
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

export { addTorrent, getFileStream, getTorrentStatus, getActiveHashes, isAvailable, getActiveTorrentFiles };
export type { TorrentStatus };
