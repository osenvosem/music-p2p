import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { searchMusic } from '../src/services/metadata.js';
import { musicbrainzService } from '../src/services/musicbrainz.js';
import { audioDbService } from '../src/services/audiodb.js';
import type { SearchResult } from '@music-p2p/shared';

vi.mock('../src/services/musicbrainz.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/musicbrainz.js')>();
  return {
    ...actual,
    musicbrainzService: {
      ...actual.musicbrainzService,
      searchMusic: vi.fn(),
    },
  };
});

vi.mock('../src/services/audiodb.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/audiodb.js')>();
  return {
    ...actual,
    audioDbService: {
      ...actual.audioDbService,
      searchMusic: vi.fn(),
    },
  };
});

const mbSearch = musicbrainzService.searchMusic as ReturnType<typeof vi.fn>;
const adbSearch = audioDbService.searchMusic as ReturnType<typeof vi.fn>;

function fullResult(query: string): SearchResult {
  return {
    query,
    tracks: [],
    artists: [
      { type: 'artist', id: 'a1', name: 'King Crimson', source: 'musicbrainz', musicbrainzId: 'a1' },
    ],
    albums: [
      { type: 'album', id: 'al1', name: 'In the Court of the Crimson King', artist: 'King Crimson', year: '1969', source: 'musicbrainz', musicbrainzId: 'al1' },
      { type: 'album', id: 'al2', name: 'Lizard', artist: 'King Crimson', year: '1970', source: 'musicbrainz', musicbrainzId: 'al2' },
    ],
    source: 'musicbrainz',
  };
}

describe('searchMusic provider fallback', () => {
  beforeEach(() => {
    closeDb();
    dbPathReset();
    initDb();
    mbSearch.mockReset();
    adbSearch.mockReset();
  });

  afterEach(() => {
    closeDb();
  });

  it('should query providers even when the DB cache has a partial artist-only match', async () => {
    // Seed a partial cache hit: an artist row with no albums/tracks
    getDb().insert(schema.artists).values({
      id: 'a1',
      name: 'King Crimson',
      source: 'musicbrainz',
      musicbrainzId: 'a1',
    }).run();

    mbSearch.mockResolvedValue(fullResult('king crimson'));
    adbSearch.mockResolvedValue({ query: 'king crimson', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('king crimson');

    expect(mbSearch).toHaveBeenCalledWith('king crimson');
    expect(result.albums.some((a) => a.name === 'In the Court of the Crimson King')).toBe(true);
  });

  it('should fall through to AudioDB when MusicBrainz returns an empty result', async () => {
    mbSearch.mockResolvedValue({ query: 'offspring', tracks: [], artists: [], albums: [], source: 'musicbrainz' });
    adbSearch.mockResolvedValue({
      query: 'offspring',
      tracks: [],
      artists: [{ type: 'artist', id: 'adb-artist', name: 'The Offspring', source: 'audiodb' }],
      albums: [{ type: 'album', id: 'adb-album', name: 'Smash', artist: 'The Offspring', source: 'audiodb' }],
      source: 'audiodb',
    });

    const result = await searchMusic('offspring');

    expect(mbSearch).toHaveBeenCalledWith('offspring');
    expect(adbSearch).toHaveBeenCalledWith('offspring');
    expect(result.source).toBe('audiodb');
    expect(result.artists[0].name).toBe('The Offspring');
  });

  it('should use the DB cache only when every provider returns nothing', async () => {
    getDb().insert(schema.artists).values({
      id: 'cached-artist',
      name: 'Some Cached Artist',
      source: 'cache',
    }).run();

    mbSearch.mockResolvedValue({ query: 'cached', tracks: [], artists: [], albums: [], source: 'musicbrainz' });
    adbSearch.mockResolvedValue({ query: 'cached', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('cached');

    expect(result.source).toBe('cache');
    expect(result.artists[0].name).toBe('Some Cached Artist');
  });

  it('should return empty results when nothing matches anywhere', async () => {
    mbSearch.mockResolvedValue({ query: 'nothing', tracks: [], artists: [], albums: [], source: 'musicbrainz' });
    adbSearch.mockResolvedValue({ query: 'nothing', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('nothing');

    expect(result.tracks).toEqual([]);
    expect(result.artists).toEqual([]);
    expect(result.albums).toEqual([]);
    expect(result.source).toBe('none');
  });
});

describe('searchMusic deduplication', () => {
  beforeEach(() => {
    closeDb();
    dbPathReset();
    initDb();
    mbSearch.mockReset();
    adbSearch.mockReset();
  });

  afterEach(() => {
    closeDb();
  });

  it('dedupes artists by normalized name and keeps the entry with cover art', async () => {
    mbSearch.mockResolvedValue({
      query: 'pink floyd',
      tracks: [],
      artists: [
        { type: 'artist', id: 'a1', name: 'Pink Floyd', source: 'musicbrainz', musicbrainzId: 'a1' },
        { type: 'artist', id: 'a2', name: 'pink floyd', source: 'musicbrainz', musicbrainzId: 'a2' },
        { type: 'artist', id: 'a3', name: 'Pink.Floyd', source: 'musicbrainz', musicbrainzId: 'a3', coverArt: 'http://x/art.jpg' },
      ],
      albums: [],
      source: 'musicbrainz',
    });
    adbSearch.mockResolvedValue({ query: 'pink floyd', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('pink floyd');

    expect(result.artists).toHaveLength(1);
    expect(result.artists[0].id).toBe('a3');
  });

  it('dedupes albums by normalized title + artist and keeps the entry with cover art', async () => {
    mbSearch.mockResolvedValue({
      query: 'king crimson',
      tracks: [],
      artists: [],
      albums: [
        { type: 'album', id: 'x1', name: 'Sleepless: The Concise King Crimson', artist: 'King Crimson', year: '1993', source: 'musicbrainz', musicbrainzId: 'x1' },
        { type: 'album', id: 'x2', name: 'Sleepless: The Concise King Crimson', artist: 'king crimson', year: '1993', source: 'musicbrainz', musicbrainzId: 'x2', coverArt: 'http://y/art.jpg' },
      ],
      source: 'musicbrainz',
    });
    adbSearch.mockResolvedValue({ query: 'king crimson', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('king crimson');

    expect(result.albums).toHaveLength(1);
    expect(result.albums[0].id).toBe('x2');
  });

  it('dedupes tracks by id', async () => {
    mbSearch.mockResolvedValue({
      query: 'creep',
      tracks: [
        { id: 't1', title: 'Creep', albumId: 'a', albumTitle: 'Pablo Honey', artistName: 'Radiohead', artistId: 'r', position: 2, source: 'musicbrainz', musicbrainzId: 't1' },
        { id: 't1', title: 'Creep', albumId: 'a', albumTitle: 'Pablo Honey', artistName: 'Radiohead', artistId: 'r', position: 2, source: 'musicbrainz', musicbrainzId: 't1' },
      ],
      artists: [],
      albums: [],
      source: 'musicbrainz',
    });
    adbSearch.mockResolvedValue({ query: 'creep', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('creep');

    expect(result.tracks).toHaveLength(1);
  });

  it('collapses artists that differ only by a leading article ("The Offspring" vs "Offspring")', async () => {
    mbSearch.mockResolvedValue({
      query: 'offspring',
      tracks: [],
      artists: [
        { type: 'artist', id: 'a1', name: 'The Offspring', source: 'musicbrainz', musicbrainzId: 'a1', coverArt: 'http://x/art.jpg' },
        { type: 'artist', id: 'a2', name: 'Offspring', source: 'musicbrainz', musicbrainzId: 'a2' },
      ],
      albums: [],
      source: 'musicbrainz',
    });
    adbSearch.mockResolvedValue({ query: 'offspring', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('offspring');

    expect(result.artists).toHaveLength(1);
    expect(result.artists[0].name).toBe('The Offspring');
  });

  it('collapses albums by the same title + article-variant artist', async () => {
    mbSearch.mockResolvedValue({
      query: 'offspring',
      tracks: [],
      artists: [],
      albums: [
        { type: 'album', id: 'y1', name: 'Smash', artist: 'The Offspring', year: '1994', source: 'musicbrainz', musicbrainzId: 'y1', coverArt: 'http://y/art.jpg' },
        { type: 'album', id: 'y2', name: 'Smash', artist: 'Offspring', year: '1994', source: 'musicbrainz', musicbrainzId: 'y2' },
      ],
      source: 'musicbrainz',
    });
    adbSearch.mockResolvedValue({ query: 'offspring', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('offspring');

    expect(result.albums).toHaveLength(1);
    expect(result.albums[0].name).toBe('Smash');
  });

  it('does not collapse album titles that differ by a leading article ("The Wall" vs "Wall")', async () => {
    mbSearch.mockResolvedValue({
      query: 'wall',
      tracks: [],
      artists: [],
      albums: [
        { type: 'album', id: 'w1', name: 'The Wall', artist: 'Pink Floyd', year: '1979', source: 'musicbrainz', musicbrainzId: 'w1' },
        { type: 'album', id: 'w2', name: 'Wall', artist: 'Pink Floyd', year: '1979', source: 'musicbrainz', musicbrainzId: 'w2' },
      ],
      source: 'musicbrainz',
    });
    adbSearch.mockResolvedValue({ query: 'wall', tracks: [], artists: [], albums: [], source: 'audiodb' });

    const result = await searchMusic('wall');

    expect(result.albums).toHaveLength(2);
  });
});
