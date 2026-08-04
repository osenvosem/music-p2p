import { describe, it, expect, beforeEach, vi } from 'vitest';
import { useSearchStore } from '../src/stores/searchStore';
import type { SearchResult } from '@music-p2p/shared';

vi.mock('@/api', () => ({ searchMusic: vi.fn() }));
import { searchMusic } from '@/api';

const searchMock = searchMusic as unknown as ReturnType<typeof vi.fn>;

function makeResult(query: string): SearchResult {
  return {
    query,
    tracks: [],
    artists: [{ type: 'artist', id: 'a1', name: 'Pink Floyd', source: 'musicbrainz' }],
    albums: [],
    source: 'musicbrainz',
  };
}

describe('searchStore', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    searchMock.mockReset();
    useSearchStore.getState().clearSearch();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sets results from the server response only', async () => {
    searchMock.mockResolvedValue(makeResult('pink floyd'));
    await useSearchStore.getState().search('pink floyd');
    expect(useSearchStore.getState().artists[0].name).toBe('Pink Floyd');
    expect(useSearchStore.getState().isLoading).toBe(false);
  });

  it('sets loading state while searching', async () => {
    let resolve: (val: SearchResult) => void;
    searchMock.mockReturnValue(new Promise(res => { resolve = res as any; }));

    const p = useSearchStore.getState().search('test');
    expect(useSearchStore.getState().isLoading).toBe(true);
    expect(useSearchStore.getState().error).toBe(null);

    resolve!(makeResult('test'));
    await p;
    expect(useSearchStore.getState().isLoading).toBe(false);
  });

  it('sets an error when the request fails', async () => {
    searchMock.mockRejectedValue(new Error('boom'));
    await useSearchStore.getState().search('pink floyd');
    expect(useSearchStore.getState().error).toContain('Search failed');
    expect(useSearchStore.getState().isLoading).toBe(false);
  });

  it('clearSearch resets state', async () => {
    searchMock.mockResolvedValue(makeResult('pink floyd'));
    await useSearchStore.getState().search('pink floyd');
    useSearchStore.getState().clearSearch();
    expect(useSearchStore.getState().query).toBe('');
    expect(useSearchStore.getState().artists).toEqual([]);
    expect(useSearchStore.getState().albums).toEqual([]);
    expect(useSearchStore.getState().tracks).toEqual([]);
    expect(useSearchStore.getState().error).toBe(null);
    expect(useSearchStore.getState().isLoading).toBe(false);
  });

  it('does not merge cached results — server response is authoritative', async () => {
    const result = makeResult('radiohead');
    result.artists = [{ type: 'artist', id: 'kb1', name: 'Radiohead', source: 'musicbrainz' }];
    searchMock.mockResolvedValue(result);

    await useSearchStore.getState().search('radiohead');
    const state = useSearchStore.getState();

    expect(state.artists).toHaveLength(1);
    expect(state.artists[0].id).toBe('kb1');
    expect(state.artists[0].name).toBe('Radiohead');
  });

  it('ignores empty query', async () => {
    await useSearchStore.getState().search('');
    expect(searchMock).not.toHaveBeenCalled();
    expect(useSearchStore.getState().isLoading).toBe(false);
  });

  it('ignores whitespace-only query', async () => {
    await useSearchStore.getState().search('   ');
    expect(searchMock).not.toHaveBeenCalled();
  });
});
