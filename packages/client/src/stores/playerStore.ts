import { create } from 'zustand';
import WebTorrent from 'webtorrent';
import type { Track } from '@music-p2p/shared';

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
  client: WebTorrent.Client | null;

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
  serverSeed?: boolean;
  streamUrl?: string;
}

let audioElement: HTMLAudioElement | null = null;
let streamTimeout: ReturnType<typeof setTimeout> | null = null;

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
    // Cancel any pending timeout from previous track
    if (streamTimeout) {
      clearTimeout(streamTimeout);
      streamTimeout = null;
    }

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

    // Destroy old audio element
    if (audioElement) {
      audioElement.pause();
      audioElement.src = '';
      audioElement.load();
      audioElement = null;
    }

    audioElement = new Audio();
    audioElement.volume = get().volume;

    // Common event listeners
    const setupAudio = () => {
      if (!audioElement) return;
      audioElement.addEventListener('canplay', () => {
        audioElement?.play()
          .then(() => set({ isPlaying: true, loading: false }))
          .catch(() => set({ error: 'Playback blocked by browser', loading: false }));
      }, { once: true });

      audioElement.addEventListener('timeupdate', () => {
        if (audioElement) {
          set({
            progress: audioElement.currentTime,
            duration: audioElement.duration || 0,
          });
        }
      });

      audioElement.addEventListener('ended', () => {
        set({ isPlaying: false, loading: false });
      });

      audioElement.addEventListener('error', () => {
        if (get().loading) {
          // Still waiting for torrent download
        } else {
          set({ error: 'Playback error', loading: false });
        }
      }, { once: true });
    };

    // Route 1: Server HTTP stream (fastest, server downloads via TCP/UDP)
    if (torrentData.serverSeed && torrentData.streamUrl) {
      audioElement.src = torrentData.streamUrl;

      // Try to play immediately, fall back to canplay
      const tryPlay = () => {
        if (!audioElement) return;
        audioElement.play()
          .then(() => set({ isPlaying: true, loading: false }))
          .catch(() => {
            // Not ready yet, wait for canplay
            audioElement!.addEventListener('canplay', () => {
              audioElement?.play()
                .then(() => set({ isPlaying: true, loading: false }))
                .catch(() => set({ error: 'Playback blocked by browser', loading: false }));
            }, { once: true });
          });
      };

      audioElement.addEventListener('timeupdate', () => {
        if (audioElement) {
          set({
            progress: audioElement.currentTime,
            duration: audioElement.duration || 0,
          });
        }
      });

      audioElement.addEventListener('ended', () => {
        set({ isPlaying: false, loading: false });
      });

      audioElement.addEventListener('error', (e) => {
        console.error('[player] audio error:', e);
        if (get().loading) {
          set({ error: 'Stream error. The torrent may have no seeders.', loading: false });
        }
      }, { once: true });

      // Start playing after a brief delay to let the src settle
      requestAnimationFrame(() => requestAnimationFrame(tryPlay));

      // Timeout
      streamTimeout = setTimeout(() => {
        if (get().loading) {
          set({ error: 'Stream timeout. The torrent may have no seeders.', loading: false });
        }
      }, 120000);
      return;
    }

    // Route 2: Browser WebTorrent P2P (fallback, needs WebRTC seeders)
    try {
      const { client } = get();
      if (!client) await get().initClient();
      const currentClient = get().client;
      if (!currentClient) return;

      const magnet = torrentData.magnetUri || `magnet:?xt=urn:btih:${torrentData.torrentHash}`;

      const torrent = await new Promise<WebTorrent.Torrent>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('No peers found. This torrent has no WebRTC seeders.')),
          30000
        );
        const onTorrent = (t: WebTorrent.Torrent) => {
          clearTimeout(timeout);
          (currentClient as any).removeListener('error', onError);
          resolve(t);
        };
        const onError = (err: Error) => {
          clearTimeout(timeout);
          (currentClient as any).removeListener('torrent', onTorrent);
          reject(err);
        };
        currentClient.on('torrent', onTorrent);
        currentClient.on('error', onError);
        currentClient.add(magnet);
      });

      const mp3Files = torrent.files.filter(
        (f) => f.name.toLowerCase().endsWith('.mp3')
      );
      const file = mp3Files[torrentData.selectedFileIndex ?? 0] || mp3Files[0];

      if (!file) {
        set({ error: 'No MP3 file found in torrent', loading: false });
        return;
      }

      file.renderTo(audioElement, { mediaType: 'audio/mpeg' });
      setupAudio();
    } catch (err) {
      console.error('Play error:', err);
      const message = err instanceof Error ? err.message : 'Failed to play track';
      set({ error: message, loading: false });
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
    if (streamTimeout) {
      clearTimeout(streamTimeout);
      streamTimeout = null;
    }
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
    if (streamTimeout) {
      clearTimeout(streamTimeout);
      streamTimeout = null;
    }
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
