import { create } from 'zustand';
import WebTorrent from 'webtorrent';
import { findFileIndex } from '@music-p2p/shared';
import type { Track } from '@music-p2p/shared';
import { collectStats, type TorrentStats } from '@/utils/torrentStats';
import { base64ToBytes } from '@/utils/base64';
import { showError } from '@/lib/toast';
import { recordPlayEvent } from '@/api';
import i18n from '@/i18n';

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
  torrentData: PlayTorrentData | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;

  initClient: () => Promise<void>;
  playTrack: (track: Track, artist: string, albumTitle: string, torrentData: PlayTorrentData, tracklist?: Track[], albumImageUrl?: string) => Promise<void>;
  warmupTorrent: (data: { torrentHash: string; magnetUri?: string | null; torrentFile?: string | null }) => void;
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

// btorrent.xyz is dead (Cloudflare 525/301) — removed to stop console error
// spam on every torrent. openwebtorrent + webtorrent.dev remain healthy.
const WEBRTC_TRACKER_URLS = [
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.webtorrent.dev',
];

const SHUFFLE_KEY = 'player:shuffle';
const REPEAT_KEY = 'player:repeat';
// WebRTC metadata handshake over public trackers reliably lands around ~11s,
// so a shorter timeout made P2P always lose the race to the server fallback.
const P2P_METADATA_TIMEOUT = 20000;
// Server-stream fallback: the server may need up to ~60s to bootstrap torrent
// metadata before any bytes flow. Fail with an error toast only after this
// window elapses with no data delivered to the audio element.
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

function waitForTorrentMetadata(torrent: any): Promise<void> {
  if (torrent.files && torrent.files.length > 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('P2P metadata timeout')), P2P_METADATA_TIMEOUT);
    const settle = (fn: () => void) => () => { clearTimeout(timeout); fn(); };
    const onReady = settle(resolve);
    const onError = settle(() => reject(new Error('P2P metadata error')));
    if (torrent.ready) { clearTimeout(timeout); resolve(); return; }
    torrent.once?.('ready', onReady);
    torrent.once?.('metadata', onReady);
    torrent.once?.('error', onError);
  });
}

let audioElement: HTMLAudioElement | null = null;
let statsInterval: ReturnType<typeof setInterval> | null = null;
let p2pFallbackTimer: ReturnType<typeof setTimeout> | null = null;
let p2pFallback: (() => void) | null = null;
let streamTimeout: ReturnType<typeof setTimeout> | null = null;
let warmHash: string | null = null;

export const usePlayerStore = create<PlayerState>((set, get) => {
  const clearStatsCollection = () => {
    if (statsInterval) { clearInterval(statsInterval); statsInterval = null; }
    if (p2pFallbackTimer) { clearTimeout(p2pFallbackTimer); p2pFallbackTimer = null; }
    if (streamTimeout) { clearTimeout(streamTimeout); streamTimeout = null; }
  };

  // Drop the previously warmed-but-never-played torrent so browsing N albums
  // doesn't leave N warm torrents downloading in the client. Never drop a
  // torrent that is currently playing.
  const dropWarmTorrent = () => {
    if (!warmHash) return;
    const client = get().client;
    const current = get().torrentHash?.toLowerCase();
    if (current === warmHash) return; // it's playing — keep it
    if (client) {
      const t = client.torrents?.find((x: any) => x.infoHash?.toLowerCase() === warmHash);
      if (t) {
        try { client.remove(t, { destroy: true }); } catch { /* ignore */ }
      }
    }
    warmHash = null;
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
      if (streamTimeout) { clearTimeout(streamTimeout); streamTimeout = null; }
      p2pFallback = null;
      currentAudio?.play()
        .then(() => set({ isPlaying: true, loading: false }))
        .catch(() => { showError(i18n.t('error.playbackBlocked')); set({ loading: false }); });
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
      if (streamTimeout) { clearTimeout(streamTimeout); streamTimeout = null; }
      if (audioElement === currentAudio && get().loading && !get().isPlaying) {
        if (p2pFallback) {
          console.warn('[player] P2P stream error, falling back to server stream');
          const fallback = p2pFallback;
          p2pFallback = null;
          // Keep the torrent in the client (file already selected in startP2P) so
          // the stats interval keeps reporting live swarm activity.
          fallback();
        } else {
          showError(i18n.t('error.noPeers'), { duration: 8000 });
          set({ loading: false });
        }
      }
    });
  };

  const startP2P = (torrent: any, track: Track, fallback: () => void) => {
    const files = torrent?.files;
    if (!files || files.length === 0) {
      fallback();
      return;
    }

    // Resolve the correct file by title/position against the real torrent files
    // (the server's selectedFileIndex can be a guess from a synthetic list).
    const realFiles = files.map((f: any, i: number) => ({ path: f.name || '', size: f.length || 0, index: i }));
    const resolvedIndex = findFileIndex(realFiles, track.title, track.position);
    let file = files[resolvedIndex];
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
        // Keep the (still-fetching) torrent alive so stats keep reporting and
        // a later resolve is reusable — don't destroy it.
        attachStatsWhenReady(torrent.infoHash, resolvedIndex);
        fallback();
      }
    }, P2P_CANPLAY_TIMEOUT);
  };

  const streamViaServer = (torrentData: PlayTorrentData, track?: Track) => {
    if (!audioElement) return;
    const params = new URLSearchParams();
    if (track) {
      params.set('trackTitle', track.title);
      if (track.position) params.set('position', String(track.position));
    }
    const qs = params.toString();
    const url = `/api/torrent/stream/${torrentData.torrentHash}/${torrentData.selectedFileIndex}${qs ? `?${qs}` : ''}`;
    audioElement.src = url;
    if (streamTimeout) clearTimeout(streamTimeout);
    streamTimeout = setTimeout(() => {
      if (get().loading && !get().isPlaying) {
        showError(i18n.t('error.noPeers'), { duration: 8000 });
        set({ loading: false });
      }
    }, STREAM_BOOTSTRAP_TIMEOUT);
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
    torrentData: null,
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
      recordPlayEvent({
        trackId: track.id,
        trackTitle: track.title,
        trackPosition: track.position,
        albumId: (track as { albumId?: string }).albumId ?? null,
        albumTitle,
        artistName: artist,
        albumImageUrl: get().albumImageUrl ?? null,
      });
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
        torrentData,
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
        streamViaServer(torrentData, track);
        return;
      }

      try {
        const currentClient = get().client;
        if (!currentClient) throw new Error('WebTorrent client not initialized');

        const existing = currentClient.torrents.find(
          (t: any) => t.infoHash?.toLowerCase() === torrentData.torrentHash.toLowerCase()
        );

        let torrent: any;
        if (existing) {
          // The warmed torrent may be magnet-only (preload answers before the
          // server caches the .torrent file) and still fetching metadata. When
          // the play response carries a cached .torrent file, prefer it: drop
          // the warm magnet and seed the file for instant metadata. WebTorrent
          // would otherwise dedup by infoHash and keep the metadata-less magnet.
          if (torrentData.torrentFile) {
            const cachedTorrentFile = torrentData.torrentFile;
            try {
              currentClient.remove(existing, { destroy: true });
            } catch { /* ignore */ }
            try {
              torrent = await new Promise<any>((resolve, reject) => {
                const timeout = setTimeout(() => reject(new Error('P2P metadata timeout')), P2P_METADATA_TIMEOUT);
                try {
                  currentClient.add(base64ToBytes(cachedTorrentFile), { strategy: 'sequential' }, (t: any) => {
                    clearTimeout(timeout);
                    addWebRtcTrackers(t);
                    resolve(t);
                  });
                } catch (err) {
                  clearTimeout(timeout);
                  reject(err);
                }
              });
            } catch (err) {
              console.warn('[player] Cached torrent file failed, waiting on warm torrent:', err);
            }
          }
          if (!torrent) {
            torrent = existing;
            // Warmed magnet torrent may still be fetching metadata: give P2P its
            // full window instead of instantly falling back to the server stream.
            if (!(existing.files && existing.files.length > 0)) {
              try {
                await waitForTorrentMetadata(existing);
              } catch (err) {
                console.warn('[player] Warmed torrent metadata timeout, falling back:', err);
                attachStatsWhenReady(torrentData.torrentHash, torrentData.selectedFileIndex);
                streamViaServer(torrentData, track);
                return;
              }
            }
          }
        } else {
          torrent = await new Promise<any>((resolve, reject) => {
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
        }

        // A newer playTrack may have taken over while this one was waiting for
        // metadata. Don't stream into the audio element it now owns.
        if (get().torrentHash?.toLowerCase() !== torrentData.torrentHash.toLowerCase()) return;

        startP2P(torrent, track, () => streamViaServer(torrentData, track));
      } catch (err) {
        console.warn('[player] P2P failed, falling back to server stream:', err);
        attachStatsWhenReady(torrentData.torrentHash, torrentData.selectedFileIndex);
        streamViaServer(torrentData, track);
      }
    },

    warmupTorrent: (data: { torrentHash: string; magnetUri?: string | null; torrentFile?: string | null }) => {
      const client = get().client;
      if (!client) return;
      const hash = data.torrentHash.toLowerCase();
      if (client.torrents?.some((t: any) => t.infoHash?.toLowerCase() === hash)) return;
      dropWarmTorrent();
      // A cached .torrent file gives instant metadata, but a corrupt value
      // (e.g. legacy Uint8Array.toString() output) must not throw and block
      // playback — fall back to the magnet URI in that case.
      let source: Uint8Array | string;
      try {
        if (data.torrentFile) {
          source = base64ToBytes(data.torrentFile);
        } else {
          source = data.magnetUri || `magnet:?xt=urn:btih:${hash}`;
        }
      } catch {
        source = data.magnetUri || `magnet:?xt=urn:btih:${hash}`;
      }
      try {
        client.add(source, { strategy: 'sequential' }, (t: any) => {
          // Warmed magnet-only torrents need wss trackers too, otherwise the
          // browser can't resolve metadata in the P2P window.
          addWebRtcTrackers(t);
          try {
            const pieceLength = t.pieceLength;
            if (pieceLength) {
              t.deselect(0, t.pieces.length - 1);
              for (const f of t.files) {
                if (/\.(mp3|flac)$/i.test(f.name || '')) {
                  const endByte = f.offset + f.length * 0.05;
                  const endPiece = Math.min(f._endPiece, Math.floor(endByte / pieceLength));
                  t.select(f._startPiece, endPiece, 1);
                }
              }
            }
          } catch { /* ignore */ }
        });
        warmHash = hash;
      } catch { /* ignore */ }
    },

    togglePause: () => {
      const { isPlaying } = get();
      if (isPlaying) {
        audioElement?.pause();
        set({ isPlaying: false });
      } else {
        audioElement?.play()
          .then(() => set({ isPlaying: true }))
          .catch(() => showError(i18n.t('error.playbackBlocked')));
      }
    },

    stop: () => {
      dropWarmTorrent();
      clearStatsCollection();
      p2pFallback = null;
      if (audioElement) {
        audioElement.pause();
        audioElement.src = '';
        audioElement.load();
        audioElement = null;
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
        torrentData: null,
        loading: false,
        torrentStats: null,
        tracklist: [],
        tracklistIndex: -1,
      });
    },

    destroy: () => {
      warmHash = null;
      clearStatsCollection();
      p2pFallback = null;
      if (audioElement) {
        audioElement.pause();
        audioElement.src = '';
        audioElement.load();
        audioElement = null;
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
        torrentData: null,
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

      const albumImageUrl = get().albumImageUrl || undefined;
      const { torrentData } = get();
      if (torrentData) {
        // Same album: reuse the in-hand torrent data — the torrent is already
        // in the client and the file resolves by title/position. No /play call.
        await get().playTrack(nextTrack, artistName, albumTitle, torrentData, tracklist, albumImageUrl);
        return;
      }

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
        await get().playTrack(nextTrack, artistName, albumTitle, torrentData, tracklist, get().albumImageUrl || undefined);
      } catch (err) {
        console.error('[player] Failed to play next track:', err);
        showError(i18n.t('error.nextTrack'));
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

      const albumImageUrl = get().albumImageUrl || undefined;
      const { torrentData } = get();
      if (torrentData) {
        // Same album: reuse the in-hand torrent data — the torrent is already
        // in the client and the file resolves by title/position. No /play call.
        await get().playTrack(prevTrack, artistName, albumTitle, torrentData, tracklist, albumImageUrl);
        return;
      }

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
        await get().playTrack(prevTrack, artistName, albumTitle, torrentData, tracklist, get().albumImageUrl || undefined);
      } catch (err) {
        console.error('[player] Failed to play previous track:', err);
        showError(i18n.t('error.prevTrack'));
        set({ loading: false });
      }
    },
  };
});
