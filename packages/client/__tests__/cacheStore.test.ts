import { describe, it, expect, beforeEach } from 'vitest';
import { useCacheStore } from '@/stores/cacheStore';

describe('cacheStore', () => {
  beforeEach(() => {
    useCacheStore.setState({ db: null });
  });

  it('should have all required methods', () => {
    const store = useCacheStore.getState();
    expect(typeof store.init).toBe('function');
    expect(typeof store.saveSearchResult).toBe('function');
    expect(typeof store.getTorrentLink).toBe('function');
    expect(typeof store.searchCache).toBe('function');
  });

  it('should return null for searchCache when db is not initialized', async () => {
    const result = await useCacheStore.getState().searchCache('test');
    expect(result).toBeNull();
  });

  it('should return null for getTorrentLink when db is not initialized', async () => {
    const result = await useCacheStore.getState().getTorrentLink('Artist', 'Album', 'Track');
    expect(result).toBeNull();
  });
});
