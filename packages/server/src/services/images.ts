import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import axios from 'axios';
import type { SearchResult, Artist, Album } from '@music-p2p/shared';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const IMAGE_DIR = path.join(__dirname, '../../../data/images');

export { IMAGE_DIR };

// In-memory cache: original URL -> local path (avoids repeated disk checks)
const urlCache = new Map<string, string>();

function ensureImageDir(): void {
  if (!fs.existsSync(IMAGE_DIR)) {
    fs.mkdirSync(IMAGE_DIR, { recursive: true });
  }
}

function isLocal(url: string): boolean {
  return url.startsWith('/api/images/') || (!/^https?:\/\//i.test(url));
}

// Download an external image server-side, cache it to disk, and return a local
// URL path served by our own server. Returns the original URL unchanged if the
// download fails (the UI falls back to its placeholder).
export async function localizeImageUrl(url: string | null | undefined): Promise<string | undefined> {
  if (!url) return undefined;
  if (isLocal(url)) return url;

  const cached = urlCache.get(url);
  if (cached) return cached;

  const hash = crypto.createHash('sha1').update(url).digest('hex');
  const extMatch = url.match(/\.(jpe?g|png|gif|webp)(?:$|\?)/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const filename = `${hash}.${ext}`;
  const filePath = path.join(IMAGE_DIR, filename);

  if (fs.existsSync(filePath)) {
    const local = `/api/images/${filename}`;
    urlCache.set(url, local);
    return local;
  }

  try {
    const resp = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: 20000,
      maxRedirects: 5,
      headers: { 'User-Agent': 'MusicP2P/1.0 (image proxy)', Accept: 'image/*' },
      validateStatus: (s) => s >= 200 && s < 300,
    });
    const data = Buffer.from(resp.data);
    if (data.length < 100) {
      console.warn(`[images] Rejecting suspiciously small image (${data.length}B): ${url}`);
      return url;
    }
    ensureImageDir();
    fs.writeFileSync(filePath, data);
    const local = `/api/images/${filename}`;
    urlCache.set(url, local);
    console.log(`[images] Cached ${url} -> ${filename} (${data.length}B)`);
    return local;
  } catch (e) {
    console.warn(`[images] Failed to download ${url}:`, (e as Error).message);
    return url;
  }
}

export async function localizeSearchResult(result: SearchResult): Promise<SearchResult> {
  return {
    ...result,
    artists: await Promise.all(
      result.artists.map(async (a) => ({
        ...a,
        coverArt: (await localizeImageUrl(a.coverArt)) ?? a.coverArt,
      }))
    ),
    albums: await Promise.all(
      result.albums.map(async (a) => ({
        ...a,
        coverArt: (await localizeImageUrl(a.coverArt)) ?? a.coverArt,
      }))
    ),
    tracks: await Promise.all(
      result.tracks.map(async (t) => ({
        ...t,
        albumImageUrl: (await localizeImageUrl(t.albumImageUrl)) ?? t.albumImageUrl,
      }))
    ),
  };
}

export async function localizeArtist(artist: Artist): Promise<Artist> {
  const imageUrl = await localizeImageUrl(artist.imageUrl);
  const discography = await Promise.all(
    (artist.discography || []).map(async (album) => ({
      ...album,
      imageUrl: (await localizeImageUrl(album.imageUrl)) ?? album.imageUrl,
    }))
  );
  return {
    ...artist,
    ...(imageUrl ? { imageUrl } : {}),
    discography,
  };
}

export async function localizeAlbum(album: Album): Promise<Album> {
  const imageUrl = await localizeImageUrl(album.imageUrl);
  return imageUrl ? { ...album, imageUrl } : album;
}
