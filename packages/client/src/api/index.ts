import axios from 'axios';
import i18n from '@/i18n';
import type { PlayHistoryEntry, TrackLikeEntry } from '@music-p2p/shared';

const API_BASE = '/api';

const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
});

export async function searchMusic(query: string, signal?: AbortSignal) {
  const response = await api.get('/search', { params: { q: query }, signal });
  return response.data;
}

export async function getArtist(id: string) {
  const response = await api.get(`/artists/${id}`);
  return response.data;
}

export async function getAlbum(albumId: string, signal?: AbortSignal) {
  const response = await api.get(`/artists/${albumId}/albums/${albumId}`, { signal });
  return response.data;
}

export class PlayError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function playTrack(
  trackId: string,
  albumId: string,
  trackTitle: string,
  artist: string,
  albumTitle: string,
  trackPosition?: number
) {
  try {
    const response = await api.post('/torrent/play', {
      trackId,
      albumId,
      trackTitle,
      artist,
      albumTitle,
      trackPosition,
    }, { timeout: 180000 });
    return response.data;
  } catch (err) {
    if (axios.isAxiosError(err) && err.response?.data?.error) {
      throw new PlayError(err.response.data.error, err.response.status);
    }
    throw new PlayError(i18n.t('error.connectServer'), 0);
  }
}

export interface PreloadResult {
  status: string;
  torrentHash: string;
  magnetUri?: string | null;
  torrentFile?: string | null;
}

export async function preloadAlbum(
  artist: string, albumTitle: string, trackTitle?: string, trackPosition?: number
): Promise<PreloadResult | null> {
  try {
    const response = await api.post('/torrent/preload', {
      artist,
      albumTitle,
      trackTitle,
      trackPosition,
    }, { timeout: 35000 });
    return response.data as PreloadResult;
  } catch {
    return null;
  }
}

export interface RecordPlayEventInput {
  trackId: string;
  trackTitle: string;
  trackPosition?: number | null;
  albumId?: string | null;
  albumTitle?: string | null;
  artistName?: string | null;
  albumImageUrl?: string | null;
}

export function recordPlayEvent(data: RecordPlayEventInput): void {
  try {
    void api.post('/history', data).catch(() => {});
  } catch {
    /* never block playback */
  }
}

export interface HistoryListResult {
  items: PlayHistoryEntry[];
  total: number;
}

export async function getHistory(limit = 100, offset = 0): Promise<HistoryListResult> {
  const response = await api.get('/history', { params: { limit, offset } });
  return response.data as HistoryListResult;
}

export async function deleteHistoryEntry(id: number): Promise<void> {
  await api.delete(`/history/${id}`);
}

export async function clearHistory(): Promise<void> {
  await api.delete('/history');
}

export interface RecordLikeInput {
  trackId: string;
  trackTitle: string;
  trackPosition?: number | null;
  albumId?: string | null;
  albumTitle?: string | null;
  artistName?: string | null;
  albumImageUrl?: string | null;
}

export interface LikesListResult {
  items: TrackLikeEntry[];
  total: number;
}

export async function getLikes(limit = 500, offset = 0): Promise<LikesListResult> {
  const response = await api.get('/likes', { params: { limit, offset } });
  return response.data as LikesListResult;
}

export async function likeTrack(data: RecordLikeInput): Promise<void> {
  await api.post('/likes', data);
}

export async function unlikeTrack(trackId: string): Promise<void> {
  await api.delete(`/likes/${encodeURIComponent(trackId)}`);
}
