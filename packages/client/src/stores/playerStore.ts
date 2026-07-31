import { create } from 'zustand';
import WebTorrent from 'webtorrent';
import type { Track } from '@music-p2p/shared';
import { useCacheStore } from './cacheStore';

export type RepeatMode = 'off' | 'album' | 'track';

interface PlayerState {
  currentTrack: Track | null;
  artistName: string;
  albumTitle: string;
  isPlaying: boolean;
  progress: number;
  duration: number;
  volume: number;
  torrentHash: string | null;
  selectedFileIndex: number | null;
  error: string | null;
  loading: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  tracklist: Track[];
  tracklistIndex: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any;

  initClient: () => Promise<void>;
  playTrack: (track: Track, artist: string, albumTitle: string, torrentData: PlayTorrentData, tracklist?: Track[]) => Promise<void>;
  togglePause: () => void;
  stop: () => void;
  destroy: () => void;
  setVolume: (volume: number) => void;
  setError: (error: string | null) => void;
  clearError: () => void;
  updateProgress: (progress: number, duration: number) => void;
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
}

const SHUFFLE_KEY = 'player:shuffle';
const REPEAT_KEY = 'player:repeat';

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

let audioElement: HTMLAudioElement | null = null;

export const usePlayerStore = create<PlayerState>((set, get) => ({
  currentTrack: null,
  artistName: '',
  albumTitle: '',
  isPlaying: false,
  progress: 0,
  duration: 0,
  volume: 0.8,
  torrentHash: null,
  selectedFileIndex: null,
  error: null,
  loading: false,
  shuffle: loadShuffle(),
  repeat: loadRepeat(),
  tracklist: [],
  tracklistIndex: -1,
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
        client.createServer({ controller });
      } catch {
        console.warn('Service worker registration failed');
      }
    }
  },

  playTrack: async (track, artist, albumTitle, torrentData, tracklist) => {
    const index = tracklist?.findIndex((t) => t.id === track.id) ?? -1;

    set({
      currentTrack: track,
      artistName: artist,
      albumTitle: albumTitle,
      torrentHash: torrentData.torrentHash,
      selectedFileIndex: torrentData.selectedFileIndex,
      error: null,
      loading: true,
      isPlaying: false,
      tracklist: tracklist || [],
      tracklistIndex: index,
    });

    const prevAudio = audioElement;
    audioElement = null;
    if (prevAudio) {
      prevAudio.pause();
      prevAudio.src = '';
      prevAudio.load();
    }

    audioElement = new Audio();
    audioElement.volume = get().volume;

    useCacheStore.getState().saveTorrentLink(
      artist, albumTitle, track.title,
      { magnetUri: torrentData.magnetUri, torrentHash: torrentData.torrentHash, fileIndex: torrentData.selectedFileIndex }
    );

    const setupAudioEvents = () => {
      if (!audioElement) return;
      audioElement.addEventListener('canplay', () => {
        audioElement?.play()
          .then(() => set({ isPlaying: true, loading: false, error: null }))
          .catch(() => set({ error: 'Playback blocked by browser', loading: false }));
      }, { once: true });

      audioElement.addEventListener('timeupdate', () => {
        if (audioElement) {
          set({ progress: audioElement.currentTime, duration: audioElement.duration || 0 });
        }
      });

      audioElement.addEventListener('ended', () => {
        get().playNext();
      }, { once: true });

      audioElement.addEventListener('error', () => {
        if (audioElement === this && get().loading && !get().isPlaying) {
          set({ error: 'Playback failed. No peers available — try again later or check network.', loading: false });
        }
      }, { once: true });
    };

    if (typeof window !== 'undefined' && !(window.RTCPeerConnection || (window as any).mozRTCPeerConnection || (window as any).webkitRTCPeerConnection)) {
      set({ error: 'WebRTC is not supported in your browser.', loading: false });
      return;
    }

    try {
      const wsUrl = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/torrent/stream?hash=${torrentData.torrentHash}&fileIndex=${torrentData.selectedFileIndex}`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Stream timeout')), 60000);
        const chunks: BlobPart[] = [];

        ws.onopen = () => console.log('[player] Stream connected');

        ws.onmessage = (event) => {
          if (typeof event.data === 'string') {
            const msg = JSON.parse(event.data);
            if (msg.type === 'ready') {
              console.log('[player] Stream ready:', msg.name, msg.size, 'bytes');
            } else if (msg.type === 'end') {
              clearTimeout(timeout);
              const blob = new Blob(chunks, { type: 'audio/mpeg' });
              const url = URL.createObjectURL(blob);
              audioElement!.src = url;
              setupAudioEvents();
              resolve();
            } else if (msg.type === 'error') {
              clearTimeout(timeout);
              reject(new Error(msg.message));
            }
          } else {
            chunks.push(event.data as ArrayBuffer);
          }
        };

        ws.onerror = () => {
          clearTimeout(timeout);
          reject(new Error('Stream connection failed'));
        };

        ws.onclose = () => {
          if (chunks.length === 0) {
            clearTimeout(timeout);
            reject(new Error('Stream closed'));
          }
        };
      });
    } catch (err) {
      console.error('[player] Stream failed:', err);
      set({ error: 'Playback failed. No peers available — try again later or check network.', loading: false });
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
        .catch(() => set({ error: 'Playback blocked by browser' }));
    }
  },

  stop: () => {
    if (audioElement) {
      audioElement.pause();
      audioElement.src = '';
      audioElement.load();
      audioElement = null;
    }
    set({
      currentTrack: null,
      isPlaying: false,
      progress: 0,
      duration: 0,
      torrentHash: null,
      selectedFileIndex: null,
      error: null,
      loading: false,
      tracklist: [],
      tracklistIndex: -1,
    });
  },

  destroy: () => {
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
      isPlaying: false,
      progress: 0,
      duration: 0,
      torrentHash: null,
      selectedFileIndex: null,
      error: null,
      loading: false,
      tracklist: [],
      tracklistIndex: -1,
      client: null,
    });
  },

  setVolume: (volume) => {
    audioElement && (audioElement.volume = volume);
    set({ volume });
  },

  setError: (error) => set({ error }),
  clearError: () => set({ error: null }),

  updateProgress: (progress, duration) => set({ progress, duration }),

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
      nextIndex = Math.floor(Math.random() * tracklist.length);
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
      set({ error: 'Failed to load next track.', loading: false });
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
      set({ error: 'Failed to load previous track.', loading: false });
    }
  },
}));
