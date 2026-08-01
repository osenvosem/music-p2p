import { describe, it, expect, beforeEach } from 'vitest';
import { useCacheStore, matchScore } from '@/stores/cacheStore';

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

describe('matchScore', () => {
  it('matches whole words only, not substrings', () => {
    const words = ['led', 'zeppelin'];
    expect(matchScore('Spoiled Egg', words)).toBe(0);
    expect(matchScore('Radiohead', words)).toBe(0);
  });

  it('scores real matches by number of query words present', () => {
    const words = ['led', 'zeppelin'];
    expect(matchScore('Led Zeppelin', words)).toBe(2);
    expect(matchScore('Led Zeppelin Jam', words)).toBe(2);
  });

  it('matches word roots across punctuation and case', () => {
    const words = ['dark', 'side'];
    expect(matchScore('The Dark Side of the Moon', words)).toBe(2);
    expect(matchScore('SIDES', words)).toBe(0);
  });
});
