import axios from 'axios';
import { create } from 'zustand';
import type { MusicResult, TrackSearchResult } from '@music-p2p/shared';
import { searchMusic } from '@/api';

interface SearchState {
  query: string;
  tracks: TrackSearchResult[];
  artists: MusicResult[];
  albums: MusicResult[];
  isLoading: boolean;
  error: string | null;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
}

let currentAbortController: AbortController | null = null;
let currentSearchId = 0;

export const useSearchStore = create<SearchState>((set) => ({
  query: '',
  tracks: [],
  artists: [],
  albums: [],
  isLoading: false,
  error: null,

  search: async (query: string) => {
    if (!query.trim()) return;
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    const searchId = ++currentSearchId;
    currentAbortController = new AbortController();
    set({ query, isLoading: true, error: null, tracks: [], artists: [], albums: [] });

    try {
      const result = await searchMusic(query, currentAbortController.signal);
      if (searchId !== currentSearchId) return;
      set({
        tracks: result.tracks,
        artists: result.artists,
        albums: result.albums,
        isLoading: false,
      });
    } catch (err) {
      if (searchId !== currentSearchId) return;
      if (axios.isAxiosError(err) && err.code === 'ERR_CANCELED') return;
      set({ isLoading: false, error: 'Search failed. Please try again.' });
    }
  },

  clearSearch: () => {
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    currentSearchId++;
    set({ query: '', tracks: [], artists: [], albums: [], isLoading: false, error: null });
  },
}));
