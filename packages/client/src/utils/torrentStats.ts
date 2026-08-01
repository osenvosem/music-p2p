export interface TorrentStats {
  numPeers: number;
  numSeeders: number;
  downloadSpeed: number;
  uploadSpeed: number;
}

export function formatSpeed(bytesPerSec: number): string {
  if (bytesPerSec < 1024) return `${bytesPerSec} B/s`;
  if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
  if (bytesPerSec < 1024 * 1024 * 1024) return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`;
  return `${(bytesPerSec / (1024 * 1024 * 1024)).toFixed(1)} GB/s`;
}

export function countSeeders(torrent: any): number {
  const wires = torrent?.wires;
  if (!Array.isArray(wires)) return 0;

  const totalPieces = torrent.pieces?.length ?? 0;
  const bitfieldLen = torrent.bitfield?.buffer?.length;

  let seeders = 0;
  for (const wire of wires) {
    const peerPieces = wire?.peerPieces;
    if (!peerPieces?.buffer?.length) continue;
    if (typeof peerPieces.setAll !== 'function' || typeof peerPieces.get !== 'function') continue;
    if (bitfieldLen !== undefined && peerPieces.buffer.length !== bitfieldLen) continue;

    let hasAll = true;
    for (let i = 0; i < totalPieces; i++) {
      if (!peerPieces.get(i)) {
        hasAll = false;
        break;
      }
    }
    if (hasAll) seeders++;
  }
  return seeders;
}

export function collectStats(torrent: any): TorrentStats | null {
  if (!torrent) return null;
  return {
    numPeers: torrent.numPeers ?? 0,
    numSeeders: countSeeders(torrent),
    downloadSpeed: torrent.downloadSpeed ?? 0,
    uploadSpeed: torrent.uploadSpeed ?? 0,
  };
}
