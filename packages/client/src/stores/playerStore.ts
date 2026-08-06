import { create } from 'zustand';
import WebTorrent from 'webtorrent';
import type { Track } from '@music-p2p/shared';
import { collectStats, type TorrentStats } from '@/utils/torrentStats';
import { base64ToBytes } from '@/utils/base64';
import { showError } from '@/lib/toast';

export type RepeatMode = 'off' | 'album' | 'track';

interface PlayerState {
  currentTrack: Track | null;
  artistName: string;
  albumTitle: string;
  albumImageUrl: string | null;
  isPlaying: boolean;
  progress: number;
  duration: number;
  buffered: number;
  volume: number;
  torrentHash: string | null;
  selectedFileIndex: number | null;
  loading: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  tracklist: Track[];
  tracklistIndex: number;
  torrentStats: TorrentStats | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;

  initClient: () => Promise<void>;
  playTrack: (track: Track, artist: string, albumTitle: string, torrentData: PlayTorrentData, tracklist?: Track[], albumImageUrl?: string) => Promise<void>;
  togglePause: () => void;
  stop: () => void;
  destroy: () => void;
  setVolume: (volume: number) => void;
  updateProgress: (progress: number, duration: number) => void;
  updateBuffered: (buffered: number) => void;
  seek: (seconds: number) => void;
  toggleShuffle: () => void;
  toggleRepeat: () => void;
  playNext: () => Promise<void>;
  playPrev: () => Promise<void>;
}

interface PlayTorrentData {
  torrentHash: string;
  files: { path: string; size: number; index: number }[];
  selectedFileIndex: number;
  magnetUri: string;
  torrentFile?: string | null;
}

const WEBRTC_TRACKER_URLS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.btorrent.xyz',
  'wss://tracker.webtorrent.dev',
];

const SHUFFLE_KEY = 'player:shuffle';
const REPEAT_KEY = 'player:repeat';
// WebRTC metadata handshake over public trackers reliably lands around ~11s,
// so a shorter timeout made P2P always lose the race to the server fallback.
const P2P_METADATA_TIMEOUT = 20000;
// Server-stream watchdog: fails only if NO data arrives within this window.
// Reset on every message (binary chunk, progress, ready) so slow-but-working
// streams are never cut off by a fixed cap.
const STREAM_IDLE_TIMEOUT = 30000;
// Before the first message, the server may be bootstrapping torrent metadata
// (no peers -> it can take up to ~60s and it sends nothing). Allow that
// window instead of killing the stream with the short idle timeout.
const STREAM_BOOTSTRAP_TIMEOUT = 90000;
const P2P_CANPLAY_TIMEOUT = 15000;
const STATS_INTERVAL = 1000;

function loadShuffle(): boolean {
  try { return localStorage.getItem(SHUFFLE_KEY) === 'true'; } catch { return false; }
}
function loadRepeat(): RepeatMode {
  try {
    const v = localStorage.getItem(REPEAT_KEY);
    if (v === 'album' || v === 'track') return v;
    return 'off';
  } catch { return 'off'; }
}

function addWebRtcTrackers(torrent: any): void {
  if (!torrent || typeof torrent.addTracker !== 'function') return;
  for (const url of WEBRTC_TRACKER_URLS) {
    try { torrent.addTracker(url); } catch { /* ignore */ }
  }
}

let audioElement: HTMLAudioElement | null = null;
let currentBlobUrl: string | null = null;
let statsInterval: ReturnType<typeof setInterval> | null = null;
let p2pFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let p2pFallback: (() => Promise<void>) | null = null;

export const usePlayerStore = create<PlayerState>((set, get) => {
  const clearStatsCollection = () => {
    if (statsInterval) { clearInterval(statsInterval); statsInterval = null; }
    if (p2pFallbackTimer) { clearTimeout(p2pFallbackTimer); p2pFallbackTimer = null; }
  };

  const startStatsCollection = (torrent: any) => {
    clearStatsCollection();
    const update = () => set({ torrentStats: collectStats(torrent) });
    update();
    statsInterval = setInterval(update, STATS_INTERVAL);
  };

  // After the P2P metadata timeout forces the server-stream fallback, keep the
  // (still-fetching) torrent alive in the client and surface its live swarm
  // stats once metadata resolves, instead of discarding the widget data.
  const attachStatsWhenReady = (hash: string, fileIndex: number) => {
    let attempts = 0;
    const check = () => {
      const currentClient = get().client;
      if (!currentClient) return;
      const t = currentClient.torrents.find((x: any) => x.infoHash?.toLowerCase() === hash.toLowerCase());
      if (!t) {
        if (attempts++ < 30) setTimeout(check, 500);
        return;
      }
      const onReady = () => {
        if (!get().client || get().torrentHash?.toLowerCase() !== hash.toLowerCase()) return;
        try {
          const file = t.files?.[fileIndex] || t.files?.find((f: any) => /\.(mp3|flac)$/i.test(f.name || ''));
          if (file) file.select();
        } catch { /* ignore */ }
        startStatsCollection(t);
      };
      if (t.ready) onReady();
      else t.once?.('ready', onReady);
    };
    check();
  };

  const setupAudioEvents = (currentAudio: HTMLAudioElement) => {
    currentAudio.addEventListener('canplay', () => {
      if (p2pFallbackTimer) { clearTimeout(p2pFallbackTimer); p2pFallbackTimer = null; }
      p2pFallback = null;
      currentAudio?.play()
        .then(() => set({ isPlaying: true, loading: false }))
        .catch(() => { showError('Playback blocked by browser'); set({ loading: false }); });
    }, { once: true });

    currentAudio.addEventListener('timeupdate', () => {
      if (currentAudio && audioElement === currentAudio) {
        set({ progress: currentAudio.currentTime, duration: currentAudio.duration || 0 });
      }
    });

    currentAudio.addEventListener('ended', () => {
      get().playNext();
    }, { once: true });

    currentAudio.addEventListener('waiting', () => {
      set({ buffered: currentAudio.buffered.length > 0 ? currentAudio.buffered.end(currentAudio.buffered.length - 1) : 0 });
    }, { once: false });

    currentAudio.addEventListener('error', () => {
      if (audioElement === currentAudio && get().loading && !get().isPlaying) {
        if (p2pFallback) {
          console.warn('[player] P2P stream error, falling back to server stream');
          const fallback = p2pFallback;
          p2pFallback = null;
          // Keep the torrent in the client (file already selected in startP2P) so
          // the stats interval keeps reporting live swarm activity.
          fallback();
        } else {
          showError('Playback failed. No peers available — try again later or check network.', { duration: 8000 });
          set({ loading: false });
        }
      }
    }, { once: true });
  };

  const startP2P = (torrent: any, fileIndex: number, fallback: () => Promise<void>) => {
    const files = torrent?.files;
    if (!files || files.length === 0) {
      fallback();
      return;
    }

    let file = files[fileIndex];
    if (!file) {
      file = files.find((f: any) => /\.(mp3|flac)$/i.test(f.name || '')) || files[0];
    }
    if (!file) {
      fallback();
      return;
    }

    p2pFallback = fallback;
    file.select();

    // Preload the first 5% of each sibling audio file so switching tracks is fast.
    try {
      const pieceLength = torrent.pieceLength;
      for (const f of files) {
        if (f !== file && /\.(mp3|flac)$/i.test(f.name || '')) {
          const endByte = f.offset + f.length * 0.05;
          const endPiece = Math.min(f._endPiece, Math.floor(endByte / pieceLength));
          torrent.select(f._startPiece, endPiece, 1);
        }
      }
    } catch { /* ignore */ }

    if (audioElement) {
      try {
        file.streamTo(audioElement);
      } catch {
        fallback();
        return;
      }
    }

    startStatsCollection(torrent);

    // If playback hasn't started within the timeout, abandon P2P and fall back.
    p2pFallbackTimer = setTimeout(() => {
      if (get().loading && audioElement) {
        console.warn('[player] P2P playback stalled, falling back to server stream');
        p2pFallback = null;
        clearStatsCollection();
        set({ torrentStats: null });
        try {
          const currentClient = get().client;
          if (currentClient && torrent.infoHash) currentClient.remove(torrent, { destroy: true });
        } catch { /* ignore */ }
        fallback();
      }
    }, P2P_CANPLAY_TIMEOUT);
  };

  const streamViaServer = async (torrentData: PlayTorrentData) => {
    const currentAudio = audioElement;
    try {
      const wsUrl = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/torrent/stream?hash=${torrentData.torrentHash}&fileIndex=${torrentData.selectedFileIndex}`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      await new Promise<void>((resolve, reject) => {
        const chunks: BlobPart[] = [];
        let receivedFirst = false;
        let idleTimer = setTimeout(() => reject(new Error('Stream timeout')), STREAM_BOOTSTRAP_TIMEOUT);
        const resetIdle = () => {
          clearTimeout(idleTimer);
          const wait = receivedFirst ? STREAM_IDLE_TIMEOUT : STREAM_BOOTSTRAP_TIMEOUT;
          idleTimer = setTimeout(() => reject(new Error('Stream timeout')), wait);
        };

        ws.onopen = () => console.log('[player] Stream connected');

        ws.onmessage = (event) => {
          receivedFirst = true;
          resetIdle();
          if (typeof event.data === 'string') {
            const msg = JSON.parse(event.data);
            if (msg.type === 'ready') {
              console.log('[player] Stream ready:', msg.name, msg.size, 'bytes');
              if (msg.progress != null) set({ buffered: msg.progress });
            } else if (msg.type === 'progress') {
              set({ buffered: msg.value });
            } else if (msg.type === 'end') {
              clearTimeout(idleTimer);
              const blob = new Blob(chunks, { type: 'audio/mpeg' });
              const url = URL.createObjectURL(blob);
              currentBlobUrl = url;
              if (currentAudio) currentAudio.src = url;
              resolve();
            } else if (msg.type === 'error') {
              clearTimeout(idleTimer);
              reject(new Error(msg.message));
            }
          } else {
            chunks.push(event.data as ArrayBuffer);
          }
        };

        ws.onerror = () => {
          clearTimeout(idleTimer);
          reject(new Error('Stream connection failed'));
        };

        ws.onclose = () => {
          if (chunks.length === 0) {
            clearTimeout(idleTimer);
            reject(new Error('Stream closed'));
          }
        };
      });
    } catch (err) {
      console.error('[player] Stream failed:', err);
      showError('Playback failed. No peers available — try again later or check network.', { duration: 8000 });
      set({ loading: false });
    }
  };

  return {
    currentTrack: null,
    artistName: '',
    albumTitle: '',
    albumImageUrl: null,
    isPlaying: false,
    progress: 0,
    duration: 0,
    buffered: 0,
    volume: 0.8,
    torrentHash: null,
    selectedFileIndex: null,
    loading: false,
    shuffle: loadShuffle(),
    repeat: loadRepeat(),
    tracklist: [],
    tracklistIndex: -1,
    torrentStats: null,
    client: null,

    initClient: async () => {
      const existingClient = get().client;
      if (existingClient) {
        try { existingClient.destroy(); } catch { /* ignore */ }
      }
      const client = new WebTorrent();
      set({ client });
      if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
        try {
          const controller = await navigator.serviceWorker.register('/sw.min.js');
          await navigator.serviceWorker.ready;
          if ((client as any).destroyed || get().client !== client) return;
          client.createServer({ controller });
        } catch (err) {
          console.warn('Service worker registration failed', err);
        }
      }
    },

    playTrack: async (track, artist, albumTitle, torrentData, tracklist, albumImageUrl) => {
      const index = tracklist?.findIndex((t) => t.id === track.id) ?? -1;
      const prevTorrentHash = get().torrentHash;

      clearStatsCollection();
      p2pFallback = null;
      set({
        currentTrack: track,
        artistName: artist,
        albumTitle: albumTitle,
        albumImageUrl: albumImageUrl || null,
        torrentHash: torrentData.torrentHash,
        selectedFileIndex: torrentData.selectedFileIndex,
        loading: true,
        isPlaying: false,
        buffered: 0,
        torrentStats: null,
        tracklist: tracklist || [],
        tracklistIndex: index,
      });

      // Stop previous audio
      const prevAudio = audioElement;
      audioElement = null;
      if (prevAudio) {
        prevAudio.pause();
        prevAudio.src = '';
        prevAudio.load();
      }
      if (currentBlobUrl) {
        URL.revokeObjectURL(currentBlobUrl);
        currentBlobUrl = null;
      }

      // Remove the previous album's torrent, but keep the same-hash torrent so
      // switching tracks within an album reuses it instead of re-adding/destroying it.
      const client = get().client;
      if (client && prevTorrentHash && prevTorrentHash.toLowerCase() !== torrentData.torrentHash.toLowerCase()) {
        try {
          const prevTorrent = client.torrents.find((t: any) => t.infoHash?.toLowerCase() === prevTorrentHash.toLowerCase());
          if (prevTorrent) client.remove(prevTorrent, { destroy: true });
        } catch { /* ignore */ }
      }

      audioElement = new Audio();
      audioElement.volume = get().volume;
      setupAudioEvents(audioElement);

      // WebRTC unavailable → go straight to the server stream fallback.
      if (typeof window !== 'undefined' && !(window.RTCPeerConnection || (window as any).mozRTCPeerConnection || (window as any).webkitRTCPeerConnection)) {
        await streamViaServer(torrentData);
        return;
      }

      try {
        const currentClient = get().client;
        if (!currentClient) throw new Error('WebTorrent client not initialized');

        const existing = currentClient.torrents.find(
          (t: any) => t.infoHash?.toLowerCase() === torrentData.torrentHash.toLowerCase()
        );

        const torrent = existing ?? await new Promise<any>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('P2P metadata timeout')), P2P_METADATA_TIMEOUT);
          try {
            const source = torrentData.torrentFile
              ? base64ToBytes(torrentData.torrentFile)
              : torrentData.magnetUri || `magnet:?xt=urn:btih:${torrentData.torrentHash}`;
            currentClient.add(source, { strategy: 'sequential' }, (t: any) => {
              clearTimeout(timeout);
              if (torrentData.torrentFile) addWebRtcTrackers(t);
              resolve(t);
            });
          } catch (err) {
            clearTimeout(timeout);
            reject(err);
          }
        });

        startP2P(torrent, torrentData.selectedFileIndex, () => streamViaServer(torrentData));
      } catch (err) {
        console.warn('[player] P2P failed, falling back to server stream:', err);
        attachStatsWhenReady(torrentData.torrentHash, torrentData.selectedFileIndex);
        await streamViaServer(torrentData);
      }
    },

    togglePause: () => {
      const { isPlaying } = get();
      if (isPlaying) {
        audioElement?.pause();
        set({ isPlaying: false });
      } else {
        audioElement?.play()
          .then(() => set({ isPlaying: true }))
          .catch(() => showError('Playback blocked by browser'));
      }
    },

    stop: () => {
      clearStatsCollection();
      p2pFallback = null;
      if (audioElement) {
        audioElement.pause();
        audioElement.src = '';
        audioElement.load();
        audioElement = null;
      }
      if (currentBlobUrl) {
        URL.revokeObjectURL(currentBlobUrl);
        currentBlobUrl = null;
      }
      // Remove active torrent from client
      const state = get();
      if (state.client && state.torrentHash) {
        try {
          const torrent = state.client.torrents.find((t: any) => t.infoHash?.toLowerCase() === state.torrentHash?.toLowerCase());
          if (torrent) state.client.remove(torrent, { destroy: true });
        } catch { /* ignore */ }
      }
      set({
        currentTrack: null,
        isPlaying: false,
        progress: 0,
        duration: 0,
        buffered: 0,
        albumImageUrl: null,
        torrentHash: null,
        selectedFileIndex: null,
        loading: false,
        torrentStats: null,
        tracklist: [],
        tracklistIndex: -1,
      });
    },

    destroy: () => {
      clearStatsCollection();
      p2pFallback = null;
      if (audioElement) {
        audioElement.pause();
        audioElement.src = '';
        audioElement.load();
        audioElement = null;
      }
      if (currentBlobUrl) {
        URL.revokeObjectURL(currentBlobUrl);
        currentBlobUrl = null;
      }
      const { client } = get();
      if (client) {
        try { client.destroy(); } catch { /* ignore */ }
      }
      set({
        currentTrack: null,
        artistName: '',
        albumTitle: '',
        albumImageUrl: null,
        isPlaying: false,
        progress: 0,
        duration: 0,
        buffered: 0,
        torrentHash: null,
        selectedFileIndex: null,
        loading: false,
        torrentStats: null,
        tracklist: [],
        tracklistIndex: -1,
        client: null,
      });
    },

    setVolume: (volume) => {
      audioElement && (audioElement.volume = volume);
      set({ volume });
    },

    updateProgress: (progress, duration) => set({ progress, duration }),
    updateBuffered: (buffered) => set({ buffered }),

    seek: (seconds) => {
      if (audioElement) {
        audioElement.currentTime = Math.max(0, Math.min(seconds, audioElement.duration || 0));
      }
    },

    toggleShuffle: () => {
      set((state) => {
        const next = !state.shuffle;
        try { localStorage.setItem(SHUFFLE_KEY, String(next)); } catch { /* noop */ }
        return { shuffle: next };
      });
    },

    toggleRepeat: () => {
      set((state) => {
        const next = state.repeat === 'off' ? 'album' : state.repeat === 'album' ? 'track' : 'off';
        try { localStorage.setItem(REPEAT_KEY, next); } catch { /* noop */ }
        return { repeat: next };
      });
    },

    playNext: async () => {
      const { tracklist, tracklistIndex, shuffle, repeat, artistName, albumTitle, loading } = get();
      if (loading) return;
      if (tracklist.length === 0) {
        set({ isPlaying: false });
        return;
      }

      let nextIndex: number;
      if (repeat === 'track') {
        nextIndex = tracklistIndex;
      } else if (shuffle) {
        if (tracklist.length <= 1) {
          nextIndex = 0;
        } else {
          do { nextIndex = Math.floor(Math.random() * tracklist.length); } while (nextIndex === tracklistIndex);
        }
      } else {
        nextIndex = tracklistIndex + 1;
        if (nextIndex >= tracklist.length) {
          if (repeat === 'album') {
            nextIndex = 0;
          } else {
            set({ isPlaying: false });
            return;
          }
        }
      }

      const nextTrack = tracklist[nextIndex];
      if (!nextTrack) return;

      try {
        const { playTrack: playTrackApi } = await import('@/api');
        const torrentData = await playTrackApi(
          nextTrack.id,
          '',
          nextTrack.title,
          artistName,
          albumTitle,
          nextTrack.position
        );
        await get().playTrack(nextTrack, artistName, albumTitle, torrentData, tracklist);
      } catch (err) {
        console.error('[player] Failed to play next track:', err);
        showError('Failed to load next track.');
        set({ loading: false });
      }
    },

    playPrev: async () => {
      const { tracklist, tracklistIndex, artistName, albumTitle, loading } = get();
      if (loading) return;
      // If more than 3 seconds into the track, restart it
      if (get().progress > 3) {
        get().seek(0);
        return;
      }

      if (tracklist.length === 0) return;

      let prevIndex = tracklistIndex - 1;
      if (prevIndex < 0) prevIndex = tracklist.length - 1;

      const prevTrack = tracklist[prevIndex];
      if (!prevTrack) return;

      try {
        const { playTrack: playTrackApi } = await import('@/api');
        const torrentData = await playTrackApi(
          prevTrack.id,
          '',
          prevTrack.title,
          artistName,
          albumTitle,
          prevTrack.position
        );
        await get().playTrack(prevTrack, artistName, albumTitle, torrentData, tracklist);
      } catch (err) {
        console.error('[player] Failed to play previous track:', err);
        showError('Failed to load previous track.');
        set({ loading: false });
      }
    },
  };
});
