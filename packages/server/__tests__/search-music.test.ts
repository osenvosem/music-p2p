import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getDb, initDb, closeDb, dbPathReset } from '../src/db';
import { searchMusic } from '../src/services/metadata.js';
import * as metadataClient from '../src/services/metadataClient.js';
import type { SearchResult } from '@music-p2p/shared';

const mockSearchMusic = vi.fn();
vi.mock('../src/services/metadataClient.js', () => ({
  searchMusic: (q: string) => mockSearchMusic(q),
  getArtist: vi.fn(),
  getAlbum: vi.fn(),
}));

beforeEach(() => {
  closeDb();
  dbPathReset();
  initDb();
  mockSearchMusic.mockReset();
});

afterEach(() => {
  closeDb();
});

describe('searchMusic delegation', () => {
  it('delegates to the metadata client', async () => {
    const result: SearchResult = {
      query: 'test',
      tracks: [],
      artists: [{ type: 'artist', id: 'a1', name: 'Test', source: 'musicbrainz' }],
      albums: [],
      source: 'musicbrainz',
    };
    mockSearchMusic.mockResolvedValue(result);

    const res = await searchMusic('test');
    expect(mockSearchMusic).toHaveBeenCalledWith('test');
    expect(res).toEqual(result);
  });
});
