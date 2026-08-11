import { describe, it, expect, vi, afterEach } from 'vitest';
import axios from 'axios';
import { isRetryableError, searchMusic, getArtist, getAlbum, getAlbumById } from '../src/services/metadataClient.js';

vi.hoisted(() => {
  globalThis.__mockGet = vi.fn();
});

vi.mock('axios', () => ({
  default: {
    create: vi.fn(() => ({ get: (globalThis as any).__mockGet })),
    isAxiosError: vi.fn(() => true),
  },
}));

const mockGet = (globalThis as any).__mockGet;

afterEach(() => {
  mockGet.mockReset();
});

describe('metadataClient', () => {
  it('proxies search to the metadata service', async () => {
    mockGet.mockResolvedValue({ data: { query: 'pf', tracks: [], artists: [], albums: [], source: 'musicbrainz' } });
    await searchMusic('pink floyd');
    expect(mockGet).toHaveBeenCalledWith('/api/search', { params: { q: 'pink floyd' }, timeout: 60000 });
  });

  it('returns null for 404 artist', async () => {
    const err: any = new Error('not found');
    err.response = { status: 404 };
    mockGet.mockRejectedValue(err);
    expect(await getArtist('missing')).toBeNull();
  });

  it('throws for non-404 errors', async () => {
    const err: any = new Error('boom');
    err.response = { status: 500 };
    mockGet.mockRejectedValue(err);
    await expect(getArtist('x')).rejects.toThrow();
  });

  it('treats transient network errors as retryable', () => {
    const mk = (code: string) => { const e: any = new Error(code); e.code = code; return e; };
    expect(isRetryableError(mk('ECONNRESET'))).toBe(true);
    expect(isRetryableError(mk('ETIMEDOUT'))).toBe(true);
    const e404: any = new Error('nf'); e404.response = { status: 404 };
    expect(isRetryableError(e404)).toBe(false);
  });

  it('proxies artist detail to the metadata service', async () => {
    const mockArtist = { id: 'a1', name: 'Test Artist', source: 'musicbrainz', discography: [] };
    mockGet.mockResolvedValue({ data: mockArtist });
    const result = await getArtist('a1');
    expect(mockGet).toHaveBeenCalledWith('/api/artists/a1');
    expect(result).toEqual(mockArtist);
  });

  it('proxies album detail to the metadata service', async () => {
    const mockAlbum = { id: 'al1', title: 'Test Album', artist: 'Test Artist', artistId: 'a1', source: 'musicbrainz', tracklist: [] };
    mockGet.mockResolvedValue({ data: mockAlbum });
    const result = await getAlbum('a1', 'al1');
    expect(mockGet).toHaveBeenCalledWith('/api/artists/a1/albums/al1');
    expect(result).toEqual(mockAlbum);
  });

  it('returns null for 404 album', async () => {
    const err: any = new Error('not found');
    err.response = { status: 404 };
    mockGet.mockRejectedValue(err);
    expect(await getAlbum('a1', 'al1')).toBeNull();
  });

  it('proxies album detail by id to the metadata service', async () => {
    const mockAlbum = { id: 'al1', title: 'Test Album', artist: 'Test Artist', artistId: 'a1', source: 'musicbrainz', tracklist: [] };
    mockGet.mockResolvedValue({ data: mockAlbum });
    const result = await getAlbumById('al1');
    expect(mockGet).toHaveBeenCalledWith('/api/albums/al1');
    expect(result).toEqual(mockAlbum);
  });
});
