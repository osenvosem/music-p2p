import { describe, it, expect, beforeEach, vi } from 'vitest';
import { searchMusic } from '../src/services/metadata.js';
import * as metadataClient from '../src/services/metadataClient.js';
import type { SearchResult } from '@music-p2p/shared';

vi.mock('../src/services/metadataClient.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/metadataClient.js')>();
  return { ...actual, searchMusic: vi.fn() };
});

const clientSearch = metadataClient.searchMusic as ReturnType<typeof vi.fn>;

function fullResult(query: string): SearchResult {
  return {
    query,
    tracks: [],
    artists: [{ type: 'artist', id: 'a1', name: 'Pink Floyd', source: 'musicbrainz', musicbrainzId: 'a1' }],
    albums: [{ type: 'album', id: 'al1', name: 'The Wall', artist: 'Pink Floyd', year: '1979', source: 'musicbrainz', musicbrainzId: 'al1' }],
    source: 'musicbrainz',
  };
}

describe('searchMusic (metadata client)', () => {
  beforeEach(() => {
    clientSearch.mockReset();
  });

  it('delegates to the metadata client', async () => {
    clientSearch.mockResolvedValue(fullResult('pink floyd'));
    const result = await searchMusic('pink floyd');
    expect(clientSearch).toHaveBeenCalledWith('pink floyd');
    expect(result.artists[0].name).toBe('Pink Floyd');
  });

  it('propagates errors from the metadata client', async () => {
    clientSearch.mockRejectedValue(new Error('Metadata service unavailable'));
    await expect(searchMusic('pink floyd')).rejects.toThrow('Metadata service unavailable');
  });
});
