import { describe, it, expect } from 'vitest';
import { mergeSearchResults } from '../src/stores/searchStore';
import type { SearchResult } from '@music-p2p/shared';

const server: SearchResult = {
  query: 'pink floyd',
  source: 'musicbrainz',
  tracks: [],
  artists: [
    { type: 'artist', id: '83d91898-7763-47d7-b03b-b92132375c47', name: 'Pink Floyd', source: 'musicbrainz' },
    { type: 'artist', id: 'b32609b0-d91e-4227-a7c5-998facfe8741', name: 'Celtic Pink Floyd', source: 'musicbrainz' },
  ],
  albums: [{ type: 'album', id: 'a1', name: 'The Wall', artist: 'Pink Floyd', source: 'musicbrainz' }],
};

const cache: SearchResult = {
  query: 'pink floyd',
  source: 'cache',
  tracks: [],
  artists: [
    // A stale cached entity with the same name but a different id (the real
    // Pink Floyd is 83d91898...; this is a 2023 "online collective").
    { type: 'artist', id: '46899869-22c3-42f2-af3b-6f91775c90cc', name: 'Pink Floyd', source: 'cache' },
    { type: 'artist', id: '83d91898-7763-47d7-b03b-b92132375c47', name: 'Pink Floyd', source: 'cache' },
    { type: 'artist', id: 'b9774956-3089-4fc2-a77e-8437b9e63a57', name: 'Pink Floyd Legend', source: 'cache' },
  ],
  albums: [{ type: 'album', id: 'c1', name: 'Some Cache Album', artist: 'Pink Floyd', source: 'cache' }],
};

describe('mergeSearchResults', () => {
  it('keeps the canonical server artist when cache holds a same-name different entity', () => {
    const merged = mergeSearchResults(server, cache);
    const pf = merged.artists.find((a) => a.name === 'Pink Floyd');
    expect(pf?.id).toBe('83d91898-7763-47d7-b03b-b92132375c47');
  });

  it('server results come first and cache only fills gaps', () => {
    const merged = mergeSearchResults(server, cache);
    expect(merged.artists[0].id).toBe('83d91898-7763-47d7-b03b-b92132375c47');
    // Cache-only entries survive as gap-fills.
    expect(merged.artists.some((a) => a.id === 'b9774956-3089-4fc2-a77e-8437b9e63a57')).toBe(true);
    expect(merged.albums.some((a) => a.id === 'c1')).toBe(true);
  });

  it('works when the server result is null (cache-only fallback)', () => {
    const merged = mergeSearchResults(null, cache);
    expect(merged.artists.some((a) => a.id === '46899869-22c3-42f2-af3b-6f91775c90cc')).toBe(true);
  });

  it('works when the cache result is null', () => {
    const merged = mergeSearchResults(server, null);
    expect(merged.artists).toHaveLength(2);
    expect(merged.artists[0].id).toBe('83d91898-7763-47d7-b03b-b92132375c47');
  });
});
