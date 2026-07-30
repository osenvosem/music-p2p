import { create } from 'zustand';
import type {
  SearchResult,
  MusicResult,
} from '@music-p2p/shared';

interface SearchState {
  query: string;
  results: MusicResult[];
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
  results: [],
  isLoading: false,
  error: null,
  setQuery: (query) => set({ query }),
  setSearchResults: (results) => set({ results: results.results, isLoading: false }),
  setLoading: (loading) => set({ isLoading: loading, error: null }),
  setError: (error) => set({ error, isLoading: false }),
  clearSearch: () => set({ query: '', results: [], isLoading: false, error: null }),
}));
