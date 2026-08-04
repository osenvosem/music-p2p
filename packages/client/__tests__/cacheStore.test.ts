import { describe, it, expect, beforeEach } from 'vitest';
import { useCacheStore, matchScore, searchTerms, minMatchCount } from '@/stores/cacheStore';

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

describe('searchTerms / minMatchCount', () => {
  it('drops stop words like "the" so they do not match everything', () => {
    expect(searchTerms('the doors')).toEqual(['doors']);
    expect(searchTerms('a pink floyd')).toEqual(['pink', 'floyd']);
  });

  it('keeps meaningful words intact', () => {
    expect(searchTerms('wish you were here')).toEqual(['wish', 'you', 'were', 'here']);
  });

  it('minMatchCount requires all words for short queries, 2 for longer ones', () => {
    expect(minMatchCount(1)).toBe(1);
    expect(minMatchCount(2)).toBe(2);
    expect(minMatchCount(3)).toBe(2);
    expect(minMatchCount(4)).toBe(2);
  });

  it('excludes weak matches that only share a single common word', () => {
    const words = searchTerms('wish you were here');
    // "I Gotta Try You Girl" only shares "you" -> below the required threshold.
    expect(matchScore('I Gotta Try You Girl', words)).toBeLessThan(minMatchCount(words.length));
    expect(matchScore('Wish You Were Here Pink Floyd', words)).toBeGreaterThanOrEqual(minMatchCount(words.length));
  });
});
