import axios from 'axios';

const API_BASE = '/api';

const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
});

export async function searchMusic(query: string) {
  const response = await api.get('/search', { params: { q: query } });
  return response.data;
}

export async function getArtist(id: string) {
  const response = await api.get(`/artists/${id}`);
  return response.data;
}

export async function playTrack(
  trackId: string,
  albumId: string,
  trackTitle: string,
  artist: string,
  albumTitle: string,
  trackPosition?: number
) {
  const response = await api.post('/torrent/play', {
    trackId,
    albumId,
    trackTitle,
    artist,
    albumTitle,
    trackPosition,
  });
  return response.data;
}
