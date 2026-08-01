import { create } from 'zustand';
import { openDB, DBSchema, IDBPDatabase } from 'idb';
import type { SearchResult, TrackSearchResult } from '@music-p2p/shared';

interface TorrentLinkEntry {
  key: string;
  magnetUri: string;
  torrentHash: string;
  fileIndex: number;
  cachedAt: number;
}

interface MusicCacheDB extends DBSchema {
  artists: { key: string; value: { id: string; name: string; imageUrl?: string; cachedAt: number }; indexes: { name: string } };
  albums: { key: string; value: { id: string; title: string; artistId: string; artistName: string; year?: string; imageUrl?: string; cachedAt: number }; indexes: { title: string; artistId: string } };
  tracks: { key: string; value: { id: string; title: string; albumId: string; albumTitle: string; artistName: string; position: number; duration?: string; cachedAt: number }; indexes: { title: string; albumId: string } };
  'search-results': { key: string; value: { query: string; result: SearchResult; cachedAt: number }; indexes: { query: string } };
  'torrent-links': { key: string; value: TorrentLinkEntry; indexes: { key: string } };
}

const DB_NAME = 'music-p2p-cache';
const DB_VERSION = 1;
const MAX_ENTRIES = 500;

interface CacheStore {
  db: IDBPDatabase<MusicCacheDB> | null;
  init: () => Promise<void>;
  saveSearchResult: (query: string, result: SearchResult) => Promise<void>;
  saveTorrentLink: (artistName: string, albumTitle: string, trackTitle: string, link: { magnetUri: string; torrentHash: string; fileIndex: number }) => Promise<void>;
  getTorrentLink: (artistName: string, albumTitle: string, trackTitle: string) => Promise<TorrentLinkEntry | null>;
  searchCache: (query: string) => Promise<SearchResult | null>;
}

export function matchScore(text: string, words: string[]): number {
  const lower = text.toLowerCase();
  const tokens: string[] = lower.match(/[a-z0-9]+/g) ?? [];
  return words.filter(w => tokens.includes(w)).length;
}

function makeTorrentKey(artistName: string, albumTitle: string, trackTitle: string): string {
  return `${artistName.toLowerCase().trim()}:${albumTitle.toLowerCase().trim()}:${trackTitle.toLowerCase().trim()}`;
}

export const useCacheStore = create<CacheStore>((set, get) => ({
  db: null,

  init: async () => {
    const db = await openDB<MusicCacheDB>(DB_NAME, DB_VERSION, {
      upgrade(database) {
        database.createObjectStore('artists', { keyPath: 'id' }).createIndex('name', 'name');
        const albumsStore = database.createObjectStore('albums', { keyPath: 'id' });
        albumsStore.createIndex('title', 'title');
        albumsStore.createIndex('artistId', 'artistId');
        const tracksStore = database.createObjectStore('tracks', { keyPath: 'id' });
        tracksStore.createIndex('title', 'title');
        tracksStore.createIndex('albumId', 'albumId');
        const searchStore = database.createObjectStore('search-results', { keyPath: 'query' });
        searchStore.createIndex('query', 'query');
        const torrentStore = database.createObjectStore('torrent-links', { keyPath: 'key' });
        torrentStore.createIndex('key', 'key');
      },
    });
    set({ db });
  },

  saveSearchResult: async (query, result) => {
    const db = get().db;
    if (!db) return;

    const now = Date.now();

    await db.put('search-results', { query, result, cachedAt: now });

    for (const artist of result.artists || []) {
      await db.put('artists', {
        id: artist.id,
        name: artist.name,
        imageUrl: artist.coverArt,
        cachedAt: now,
      });
    }

    for (const album of result.albums || []) {
      await db.put('albums', {
        id: album.id,
        title: album.name,
        artistId: album.artistId || '',
        artistName: album.artist || '',
        year: album.year,
        imageUrl: album.coverArt,
        cachedAt: now,
      });
    }

    for (const track of result.tracks || []) {
      await db.put('tracks', {
        id: track.id,
        title: track.title,
        albumId: track.albumId,
        albumTitle: track.albumTitle,
        artistName: track.artistName,
        position: track.position,
        duration: track.duration,
        cachedAt: now,
      });
    }

    await evictOld('artists', MAX_ENTRIES, db);
    await evictOld('albums', MAX_ENTRIES, db);
    await evictOld('tracks', MAX_ENTRIES, db);
  },

  saveTorrentLink: async (artistName, albumTitle, trackTitle, link) => {
    const db = get().db;
    if (!db) return;
    const key = makeTorrentKey(artistName, albumTitle, trackTitle);
    await db.put('torrent-links', {
      key,
      magnetUri: link.magnetUri,
      torrentHash: link.torrentHash,
      fileIndex: link.fileIndex,
      cachedAt: Date.now(),
    });
  },

  getTorrentLink: async (artistName, albumTitle, trackTitle) => {
    const db = get().db;
    if (!db) return null;
    const key = makeTorrentKey(artistName, albumTitle, trackTitle);
    const result = await db.get('torrent-links', key);
    return result ?? null;
  },

  searchCache: async (query) => {
    const db = get().db;
    if (!db) return null;

    const lowerQuery = query.toLowerCase().trim();
    const words = lowerQuery.split(/\s+/).filter(w => w.length > 1);
    if (words.length === 0) return null;

    const cached = await db.get('search-results', query);
    if (cached && Date.now() - cached.cachedAt < 24 * 60 * 60 * 1000) {
      return cached.result;
    }

    const tracks = await db.getAllFromIndex('tracks', 'title');
    const artists = await db.getAllFromIndex('artists', 'name');
    const albums = await db.getAllFromIndex('albums', 'title');

    const score = (text: string) => matchScore(text, words);
    const filteredTracks = tracks
      .filter(t => score(t.title) > 0 || score(t.artistName) > 0)
      .sort((a, b) => score(b.title) - score(a.title))
      .slice(0, 10)
      .map(t => ({
        id: t.id, title: t.title, albumId: t.albumId, albumTitle: t.albumTitle,
        artistName: t.artistName, artistId: '', position: t.position,
        duration: t.duration, source: 'cache',
      } as TrackSearchResult));

    const filteredArtists = artists
      .filter(a => score(a.name) > 0)
      .slice(0, 5)
      .map(a => ({
        type: 'artist' as const, id: a.id, name: a.name, coverArt: a.imageUrl, source: 'cache',
      }));

    const filteredAlbums = albums
      .filter(a => score(a.title) > 0)
      .slice(0, 15)
      .map(a => ({
        type: 'album' as const, id: a.id, name: a.title, artist: a.artistName,
        year: a.year, coverArt: a.imageUrl, source: 'cache',
      }));

    if (filteredTracks.length === 0 && filteredArtists.length === 0 && filteredAlbums.length === 0) {
      return null;
    }

    return {
      query,
      tracks: filteredTracks,
      artists: filteredArtists,
      albums: filteredAlbums,
      source: 'cache',
    };
  },
}));

async function evictOld(storeName: keyof MusicCacheDB, maxEntries: number, db: IDBPDatabase<MusicCacheDB>) {
  const sn = storeName as string;
  const store = db.transaction(sn as any, 'readonly').store;
  const count = await store.count();
  if (count <= maxEntries) return;

  const all = await store.getAll();
  all.sort((a, b) => a.cachedAt - b.cachedAt);
  const toDelete = Math.floor(count * 0.1);
  const deleteTx = db.transaction(sn as any, 'readwrite');
  for (let i = 0; i < toDelete; i++) {
    const entry = all[i];
    const key = (entry as any).id || (entry as any).key || (entry as any).query;
    if (key) deleteTx.store.delete(key);
  }
  await deleteTx.done;
}
