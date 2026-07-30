import { create } from 'zustand';
import WebTorrent from 'webtorrent';
import type { Track } from '@music-p2p/shared';
import { useCacheStore } from './cacheStore';

interface WTTorrent {
  infoHash: string;
  files: WTFile[];
  pieceLength: number;
  pieces: Array<{ length: number; missing: number } | null>;
}

interface WTFile {
  name: string;
  length: number;
  select: (start?: number, end?: number, priority?: number) => void;
  renderTo: (el: HTMLMediaElement, opts?: Record<string, unknown>) => void;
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

    if (audioElement) {
      audioElement.pause();
      audioElement.src = '';
      audioElement.load();
      audioElement = null;
    }

    audioElement = new Audio();
    audioElement.volume = get().volume;

    let p2pFailed = false;
    let fallbackTriggered = false;

    const tryServerFallback = () => {
      if (fallbackTriggered || p2pFailed) return;
      fallbackTriggered = true;
      console.warn('[player] Falling back to server stream');

      if (audioElement) {
        audioElement.pause();
        audioElement.src = '';
        audioElement.load();
      }

      if (torrentData.serverSeed && torrentData.streamUrl && audioElement) {
        audioElement.src = torrentData.streamUrl;
        setupAudioEventsForPlayback();
      } else {
        set({ error: 'No playback source available', loading: false });
      }
    };

    const setupAudioEventsForPlayback = () => {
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
          set({ error: 'Playback failed. No seeders available.', loading: false });
        }
      }, { once: true });
    };

    useCacheStore.getState().saveTorrentLink(
      artist, albumTitle, track.title,
      { magnetUri: torrentData.magnetUri, torrentHash: torrentData.torrentHash, fileIndex: torrentData.selectedFileIndex }
    );

    // Route 1 (Primary): Browser WebTorrent P2P
    try {
      const { client } = get();
      if (!client) await get().initClient();
      const currentClient = get().client;
      if (!currentClient) {
        tryServerFallback();
        return;
      }

      const magnet = torrentData.magnetUri || `magnet:?xt=urn:btih:${torrentData.torrentHash}`;

      const existingTorrent = (currentClient as any).torrents?.find(
        (t: WTTorrent) => t.infoHash === torrentData.torrentHash
      );

      if (existingTorrent) {
        await setupP2PPlayback(existingTorrent, torrentData.selectedFileIndex);
        return;
      }

      const torrent = await new Promise<WTTorrent>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('P2P timeout')),
          15000
        );
        (currentClient as any).add(magnet, { strategy: 'sequential' }, (t: WTTorrent) => {
          clearTimeout(timeout);
          resolve(t);
        });
        (currentClient as any).once('error', (err: Error) => {
          clearTimeout(timeout);
          reject(err);
        });
      });

      await setupP2PPlayback(torrent, torrentData.selectedFileIndex);
    } catch (err) {
      p2pFailed = true;
      console.warn('[player] P2P failed, falling back to server stream:', err);
      tryServerFallback();
    }

    async function setupP2PPlayback(torrent: WTTorrent, fileIndex: number) {
      const mp3Files = torrent.files.filter((f: WTFile) => f.name.toLowerCase().endsWith('.mp3'));
      const file = mp3Files[fileIndex] || mp3Files[0];

      if (!file) {
        set({ error: 'No MP3 file found in torrent', loading: false });
        return;
      }

      file.select();

      torrent.files.forEach((f: WTFile) => {
        if (f !== file && f.name.toLowerCase().endsWith('.mp3')) {
          const fivePercentBytes = Math.floor(f.length * 0.05);
          const pieceLength = torrent.pieceLength;
          const endPiece = Math.min(Math.ceil(fivePercentBytes / pieceLength), torrent.pieces.length - 1);
          try { f.select(0, endPiece, 1); } catch { /* ignore */ }
        }
      });

      // Set up audio error handler for P2P fallback BEFORE renderTo
      audioElement!.onerror = () => {
        if (!p2pFailed && get().loading) {
          p2pFailed = true;
          tryServerFallback();
        }
      };

      file.renderTo(audioElement!, { mediaType: 'audio/mpeg' });

      // Set up canplay/timeupdate/ended
      audioElement!.addEventListener('canplay', () => {
        audioElement?.play()
          .then(() => set({ isPlaying: true, loading: false }))
          .catch(() => set({ error: 'Playback blocked by browser', loading: false }));
      }, { once: true });

      audioElement!.addEventListener('timeupdate', () => {
        if (audioElement) {
          set({ progress: audioElement.currentTime, duration: audioElement.duration || 0 });
        }
      });

      audioElement!.addEventListener('ended', () => {
        set({ isPlaying: false, loading: false });
      });

      // If audio doesn't start playing within 15s, fall back to server
      streamTimeout = setTimeout(() => {
        if (get().loading && !get().isPlaying && !p2pFailed) {
          p2pFailed = true;
          tryServerFallback();
        }
      }, 15000);
    }

    // Server stream timeout
    if (torrentData.serverSeed && torrentData.streamUrl) {
      streamTimeout = setTimeout(() => {
        if (get().loading && !get().isPlaying) {
          set({ error: 'Stream timeout. The torrent may have no seeders.', loading: false });
        }
      }, 120000);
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
