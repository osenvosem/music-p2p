import { describe, it, expect } from 'vitest';
import { dedupeSearchResult } from '../src/utils/dedupeSearch';
import type { SearchResult } from '@music-p2p/shared';

describe('dedupeSearchResult', () => {
  it('dedupes artists by normalized name and keeps the entry with cover art', () => {
    const result: SearchResult = {
      query: 'pink floyd',
      source: 'cache',
      tracks: [],
      artists: [
        { type: 'artist', id: 'a1', name: 'Pink Floyd', source: 'cache' },
        { type: 'artist', id: 'a2', name: 'pink floyd', source: 'cache' },
        { type: 'artist', id: 'a3', name: 'Pink.Floyd', source: 'cache', coverArt: 'http://x/art.jpg' },
      ],
      albums: [],
    };

    const deduped = dedupeSearchResult(result);

    expect(deduped.artists).toHaveLength(1);
    expect(deduped.artists[0].id).toBe('a3');
  });

  it('dedupes albums by normalized title + artist and keeps the entry with cover art', () => {
    const result: SearchResult = {
      query: 'king crimson',
      source: 'cache',
      tracks: [],
      artists: [],
      albums: [
        { type: 'album', id: 'b1', name: 'Sleepless: The Concise King Crimson', artist: 'King Crimson', year: '1993', source: 'cache' },
        { type: 'album', id: 'b2', name: 'Sleepless: The Concise King Crimson', artist: 'king crimson', year: '1993', source: 'cache', coverArt: 'http://y/art.jpg' },
      ],
    };

    const deduped = dedupeSearchResult(result);

    expect(deduped.albums).toHaveLength(1);
    expect(deduped.albums[0].id).toBe('b2');
  });

  it('dedupes tracks by id', () => {
    const result: SearchResult = {
      query: 'creep',
      source: 'cache',
      artists: [],
      albums: [],
      tracks: [
        { id: 't1', title: 'Creep', albumId: 'a', albumTitle: 'Pablo Honey', artistName: 'Radiohead', artistId: 'r', position: 2, source: 'cache' },
        { id: 't1', title: 'Creep', albumId: 'a', albumTitle: 'Pablo Honey', artistName: 'Radiohead', artistId: 'r', position: 2, source: 'cache' },
      ],
    };

    const deduped = dedupeSearchResult(result);

    expect(deduped.tracks).toHaveLength(1);
  });

  it('does not merge distinct albums that share a word-order-flipped title', () => {
    const result: SearchResult = {
      query: 'king crimson',
      source: 'cache',
      tracks: [],
      artists: [],
      albums: [
        { type: 'album', id: 'c1', name: 'Heartbeat: The Abbreviated King Crimson', artist: 'King Crimson', year: '1991', source: 'cache' },
        { type: 'album', id: 'c2', name: 'The Abbreviated King Crimson: Heartbeat', artist: 'King Crimson', year: '1991', source: 'cache' },
      ],
    };

    const deduped = dedupeSearchResult(result);

    expect(deduped.albums).toHaveLength(2);
  });

  it('collapses artists that differ only by a leading article ("The Offspring" vs "Offspring")', () => {
    const result: SearchResult = {
      query: 'offspring',
      source: 'cache',
      tracks: [],
      artists: [
        { type: 'artist', id: 'a1', name: 'The Offspring', source: 'cache', coverArt: 'http://x/art.jpg' },
        { type: 'artist', id: 'a2', name: 'Offspring', source: 'cache' },
      ],
      albums: [],
    };

    const deduped = dedupeSearchResult(result);

    expect(deduped.artists).toHaveLength(1);
    expect(deduped.artists[0].name).toBe('The Offspring');
  });

  it('collapses albums by the same title + article-variant artist', () => {
    const result: SearchResult = {
      query: 'offspring',
      source: 'cache',
      tracks: [],
      artists: [],
      albums: [
        { type: 'album', id: 'd1', name: 'Smash', artist: 'The Offspring', year: '1994', source: 'cache', coverArt: 'http://y/art.jpg' },
        { type: 'album', id: 'd2', name: 'Smash', artist: 'Offspring', year: '1994', source: 'cache' },
      ],
    };

    const deduped = dedupeSearchResult(result);

    expect(deduped.albums).toHaveLength(1);
    expect(deduped.albums[0].id).toBe('d1');
  });

  it('does not collapse album titles that differ by a leading article ("The Wall" vs "Wall")', () => {
    const result: SearchResult = {
      query: 'wall',
      source: 'cache',
      tracks: [],
      artists: [],
      albums: [
        { type: 'album', id: 'w1', name: 'The Wall', artist: 'Pink Floyd', year: '1979', source: 'cache' },
        { type: 'album', id: 'w2', name: 'Wall', artist: 'Pink Floyd', year: '1979', source: 'cache' },
      ],
    };

    const deduped = dedupeSearchResult(result);

    expect(deduped.albums).toHaveLength(2);
  });
});
