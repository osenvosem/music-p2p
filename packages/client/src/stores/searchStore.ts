import axios from 'axios';
import { create } from 'zustand';
import type { MusicResult, TrackSearchResult } from '@music-p2p/shared';
import { searchMusic } from '@/api';
import { useCacheStore } from '@/stores/cacheStore';

interface SearchState {
  query: string;
  tracks: TrackSearchResult[];
  artists: MusicResult[];
  albums: MusicResult[];
  isLoading: boolean;
  isCacheOnly: boolean;
  error: string | null;
  search: (query: string) => Promise<void>;
  clearSearch: () => void;
}

// Module-level AbortController to cancel in-flight search requests
let currentAbortController: AbortController | null = null;
// Monotonically increasing counter to detect stale responses
let currentSearchId = 0;

export const useSearchStore = create<SearchState>((set) => ({
  query: '',
  tracks: [],
  artists: [],
  albums: [],
  isLoading: false,
  isCacheOnly: false,
  error: null,

  search: async (query: string) => {
    if (!query.trim()) return;

    // Cancel previous in-flight request
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }

    // Increment search id so stale responses are ignored
    const searchId = ++currentSearchId;
    currentAbortController = new AbortController();

    set({ query, isLoading: true, isCacheOnly: false, error: null, tracks: [], artists: [], albums: [] });

    // Search cache immediately
    const cacheResult = await useCacheStore.getState().searchCache(query);
    if (cacheResult && searchId === currentSearchId) {
      set({
        tracks: cacheResult.tracks || [],
        artists: cacheResult.artists || [],
        albums: cacheResult.albums || [],
        isCacheOnly: true,
      });
    }

    // Fetch from server in parallel
    try {
      const serverResult = await searchMusic(query, currentAbortController.signal);

      // Ignore if a newer search has started
      if (searchId !== currentSearchId) return;

      // Save to cache
      await useCacheStore.getState().saveSearchResult(query, serverResult);

      // Ignore if a newer search has started (saveSearchResult may be async)
      if (searchId !== currentSearchId) return;

      // Merge: deduplicate by id, prefer server results
      const mergeById = <T extends { id: string }>(server: T[], cache: T[]) => {
        const map = new Map<string, T>();
        for (const item of cache) map.set(item.id, item);
        for (const item of server) map.set(item.id, item);
        return Array.from(map.values());
      };

      set({
        tracks: mergeById(serverResult.tracks || [], cacheResult?.tracks || []),
        artists: mergeById(serverResult.artists || [], cacheResult?.artists || []),
        albums: mergeById(serverResult.albums || [], cacheResult?.albums || []),
        isLoading: false,
        isCacheOnly: false,
      });
    } catch (err) {
      if (searchId !== currentSearchId) return;
      if (axios.isAxiosError(err) && err.code === 'ERR_CANCELED') return;
      set({ isLoading: false, isCacheOnly: false });
      if (!cacheResult) {
        set({ error: 'Search failed. Please try again.' });
      }
    }
  },

  clearSearch: () => {
    if (currentAbortController) {
      currentAbortController.abort();
      currentAbortController = null;
    }
    currentSearchId++;
    set({ query: '', tracks: [], artists: [], albums: [], isLoading: false, isCacheOnly: false, error: null });
  },
}));
