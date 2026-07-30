import { create } from 'zustand';
import type { Artist } from '@music-p2p/shared';

interface ArtistState {
  artist: Artist | null;
  isLoading: boolean;
  error: string | null;
  setArtist: (artist: Artist) => void;
  clearArtist: () => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
}

export const useArtistStore = create<ArtistState>((set) => ({
  artist: null,
  isLoading: false,
  error: null,
  setArtist: (artist) => set({ artist, isLoading: false, error: null }),
  clearArtist: () => set({ artist: null, isLoading: false, error: null }),
  setLoading: (loading) => set({ isLoading: loading, error: null }),
  setError: (error) => set({ error, isLoading: false }),
}));
