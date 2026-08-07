// WebRTC (wss://) trackers for browser-to-browser and server-to-browser P2P.
// tracker.btorrent.xyz is NOT included: it is dead (Cloudflare 525 / 301,
// never completes the WebSocket upgrade) and spams console errors on every
// torrent. openwebtorrent + webtorrent.dev are the remaining healthy ones.
export const WEBRTC_TRACKERS = [
  'wss%3A%2F%2Ftracker.openwebtorrent.com',
  'wss%3A%2F%2Ftracker.webtorrent.dev',
];

// TCP/UDP trackers for discovering regular BitTorrent peers.
// Known-dead trackers removed: leechers-paradise, coppersurfer, open.demonii.
export const TCP_TRACKERS = [
  'udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce',
  'udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce',
  'udp%3A%2F%2Fexodus.desync.com%3A6969%2Fannounce',
  'udp%3A%2F%2Ftracker.openbittorrent.com%3A6969%2Fannounce',
  'udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce',
  'udp%3A%2F%2Fopen.tracker.cl%3A1337%2Fannounce',
  'udp%3A%2F%2Ftracker.dler.org%3A6969%2Fannounce',
  'udp%3A%2F%2Ftracker.tiny-vps.com%3A6969%2Fannounce',
  'http%3A%2F%2Ftracker.openbittorrent.com%3A80%2Fannounce',
  'https%3A%2F%2Ftracker.gbitt.info%2Fannounce',
];

// Append both WebRTC and TCP/UDP trackers to a magnet URI.
export function ensureTrackers(magnetUri: string): string {
  const trackers = [...WEBRTC_TRACKERS, ...TCP_TRACKERS];
  const base = magnetUri.replace(/&tr=[^&]*/g, '');
  return `${base}&tr=${trackers.join('&tr=')}`;
}

// Return magnet URI with only wss:// trackers for browser P2P discovery.
export function addWebRTCTrackers(magnetUri: string): string {
  const base = magnetUri.replace(/&tr=[^&]*/g, '');
  return `${base}&tr=${WEBRTC_TRACKERS.join('&tr=')}`;
}
