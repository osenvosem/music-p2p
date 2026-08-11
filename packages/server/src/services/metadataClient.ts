import axios, { AxiosError } from 'axios';
import type { SearchResult, Artist, Album } from '@music-p2p/shared';

const BASE = process.env.METADATA_SERVICE_URL || 'http://localhost:5555';

const client = axios.create({ baseURL: BASE, timeout: 60000 });

export function isRetryableError(err: unknown): boolean {
  const e = err as AxiosError;
  const status = e?.response?.status;
  if (status === 429 || status === 502 || status === 503) return true;
  if (e?.code === 'ECONNABORTED' || e?.code === 'ERR_NETWORK' || e?.code === 'ECONNRESET' ||
      e?.code === 'ETIMEDOUT' || e?.code === 'EPIPE') return true;
  return false;
}

export async function searchMusic(query: string): Promise<SearchResult> {
  const { data } = await client.get('/api/search', { params: { q: query }, timeout: 60000 });
  return data as SearchResult;
}

export async function getArtist(id: string): Promise<Artist | null> {
  try {
    const { data } = await client.get(`/api/artists/${id}`);
    return data as Artist;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 404) return null;
    throw err;
  }
}

export async function getAlbum(artistId: string, albumId: string): Promise<Album | null> {
  try {
    const { data } = await client.get(`/api/artists/${artistId}/albums/${albumId}`);
    return data as Album;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 404) return null;
    throw err;
  }
}

export async function getAlbumById(albumId: string): Promise<Album | null> {
  try {
    const { data } = await client.get(`/api/albums/${albumId}`);
    return data as Album;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.status === 404) return null;
    throw err;
  }
}
