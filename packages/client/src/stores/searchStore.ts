import { create } from 'zustand';
import type {
  SearchResult,
  MusicResult,
  TrackSearchResult,
} from '@music-p2p/shared';

interface SearchState {
  query: string;
  tracks: TrackSearchResult[];
  artists: MusicResult[];
  albums: MusicResult[];
  isLoading: boolean;
  error: string | null;
  setQuery: (query: string) => void;
  setSearchResults: (results: SearchResult) => void;
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  clearSearch: () => void;
}

export const useSearchStore = create<SearchState>((set) => ({
  query: '',
  tracks: [],
  artists: [],
  albums: [],
  isLoading: false,
  error: null,
  setQuery: (query) => set({ query }),
  setSearchResults: (results) => set({
    tracks: results.tracks || [],
    artists: results.artists || [],
    albums: results.albums || [],
    isLoading: false,
  }),
  setLoading: (loading) => set({ isLoading: loading, error: null }),
  setError: (error) => set({ error, isLoading: false }),
  clearSearch: () => set({ query: '', tracks: [], artists: [], albums: [], isLoading: false, error: null }),
}));
