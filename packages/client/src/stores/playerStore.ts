import { create } from 'zustand';
import WebTorrent from 'webtorrent';
import type { Track } from '@music-p2p/shared';
import { useCacheStore } from './cacheStore';

// Check if browser supports WebRTC (required for P2P playback)
export function isWebRTCSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!(window.RTCPeerConnection || (window as any).mozRTCPeerConnection || (window as any).webkitRTCPeerConnection)
  );
}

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
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: any; // WebTorrent.Instance — types package not available for v3

  initClient: () => Promise<void>;
  playTrack: (track: Track, artist: string, albumTitle: string, torrentData: PlayTorrentData) => Promise<void>;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  destroy: () => void;
  setVolume: (volume: number) => void;
  setError: (error: string | null) => void;
  updateProgress: (progress: number, duration: number) => void;
}

interface PlayTorrentData {
  torrentHash: string;
  files: { path: string; size: number; index: number }[];
  selectedFileIndex: number;
  magnetUri: string;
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
  client: null,

  initClient: async () => {
    const existingClient = get().client;
    if (existingClient) {
      try {
        existingClient.destroy();
      } catch { /* ignore */ }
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

  playTrack: async (track, artist, albumTitle, torrentData) => {
    set({
      currentTrack: track,
      artistName: artist,
      albumTitle: albumTitle,
      torrentHash: torrentData.torrentHash,
      selectedFileIndex: torrentData.selectedFileIndex,
      error: null,
      loading: true,
      isPlaying: false,
    });

    if (audioElement) {
      audioElement.pause();
      audioElement.src = '';
      audioElement.load();
      audioElement = null;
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
          .then(() => set({ isPlaying: true, loading: false }))
          .catch(() => set({ error: 'Playback blocked by browser', loading: false }));
      }, { once: true });

      audioElement.addEventListener('timeupdate', () => {
        if (audioElement) {
          set({ progress: audioElement.currentTime, duration: audioElement.duration || 0 });
        }
      });

      audioElement.addEventListener('ended', () => {
        set({ isPlaying: false, loading: false });
      });

      audioElement.addEventListener('error', () => {
        if (get().loading && !get().isPlaying) {
          set({ error: 'Playback failed. No P2P peers available — try again later or check network.', loading: false });
        }
      }, { once: true });
    };

    // P2P playback via WebRTC.
    // Browser connects to server (WebTorrent v3, native WebRTC + TCP/UDP) and other browser clients
    // through shared wss:// trackers. Every client automatically seeds to other peers.
    if (!isWebRTCSupported()) {
      set({ error: 'WebRTC is not supported in your browser. P2P playback requires a modern browser (Chrome, Firefox, Edge, Safari).', loading: false });
      return;
    }

    try {
      // Stream audio data from server's torrent via WebSocket
      // Server seeds the torrent from P2P swarm and streams file data to browser
      const wsUrl = `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}/api/torrent/stream?hash=${torrentData.torrentHash}&fileIndex=${torrentData.selectedFileIndex}`;
      const ws = new WebSocket(wsUrl);
      ws.binaryType = 'arraybuffer';

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Stream timeout')), 60000);

        ws.onopen = () => console.log('[player] Stream connected');

        // Collect audio data and create blob URL
        const chunks: BlobPart[] = [];

        ws.onmessage = (event) => {
          if (typeof event.data === 'string') {
            const msg = JSON.parse(event.data);
            if (msg.type === 'ready') {
              console.log('[player] Stream ready:', msg.name, msg.size, 'bytes');
            } else if (msg.type === 'end') {
              clearTimeout(timeout);
              console.log('[player] Stream end, chunks:', chunks.length);
              // Create blob from collected chunks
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

        ws.onerror = (err) => {
          console.error('[player] Stream error:', err);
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

  pause: () => {
    audioElement?.pause();
    set({ isPlaying: false });
  },

  resume: () => {
    audioElement?.play()
      .then(() => set({ isPlaying: true }))
      .catch(() => set({ error: 'Playback blocked by browser' }));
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
      try {
        client.destroy();
      } catch { /* ignore */ }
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
      client: null,
    });
  },

  setVolume: (volume) => {
    audioElement && (audioElement.volume = volume);
    set({ volume });
  },

  setError: (error) => set({ error }),

  updateProgress: (progress, duration) => set({ progress, duration }),
}));
