import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset, schema } from '../src/db';
import { audioDbService } from '../src/services/audiodb.js';

vi.mock('axios', () => ({
  default: {
    get: vi.fn(),
  },
}));

import axios from 'axios';

const axiosGet = axios.get as ReturnType<typeof vi.fn>;

function seedCachedAlbum(id: string): void {
  const db = getDb();
  db.insert(schema.artists).values({
    id: 'artist-adb',
    name: 'King Crimson',
    source: 'audiodb',
  }).run();

  db.insert(schema.albums).values({
    id,
    title: 'Islands',
    source: 'audiodb',
    artistId: 'artist-adb',
    artistName: 'King Crimson',
    year: '1971',
    imageUrl: 'https://example.com/cover.jpg',
    musicbrainzId: '294ffbbb-75bb-3f65-b309-94a99fa3c194',
  }).run();
}

describe('audioDbService.getAlbum for numeric AudioDB album ids', () => {
  beforeEach(() => {
    closeDb();
    dbPathReset();
    initDb();
    axiosGet.mockReset();
  });

  afterEach(() => {
    closeDb();
  });

  it('should fetch tracks via track.php for a cached numeric album id with no tracks', async () => {
    const albumId = '2120221';
    seedCachedAlbum(albumId);

    axiosGet.mockResolvedValue({
      data: {
        track: [
          { idTrack: 't1', intTrackNumber: 1, strTrack: 'Formentera Lady', intDuration: 345000, strMusicBrainzID: 'mb-1' },
          { idTrack: 't2', intTrackNumber: 2, strTrack: 'Sailor\'s Tale', intDuration: 545000, strMusicBrainzID: 'mb-2' },
        ],
      },
    });

    const album = await audioDbService.getAlbum(albumId);

    expect(album).not.toBeNull();
    expect(album!.tracklist).toHaveLength(2);
    expect(album!.tracklist[0].title).toBe('Formentera Lady');
    expect(album!.tracklist[1].position).toBe(2);

    const trackCall = axiosGet.mock.calls.find((call: any) => String(call[0]).includes('track.php'));
    expect(trackCall).toBeDefined();
    expect(trackCall![1].params.m).toBe(albumId);
  });

  it('should return null when track.php has no data', async () => {
    const albumId = '2120221';
    seedCachedAlbum(albumId);

    axiosGet.mockResolvedValue({ data: { track: [] } });

    const album = await audioDbService.getAlbum(albumId);

    expect(album).toBeNull();
  });
});
