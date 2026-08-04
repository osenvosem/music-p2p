import axios, { AxiosInstance, AxiosError } from 'axios';
import crypto from 'crypto';
import { eq, asc, or } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import type {
  SearchResult,
  MusicResult,
  TrackSearchResult,
  Artist,
  Album,
  Track,
  MetadataProvider,
} from '@music-p2p/shared';

const MB_BASE = 'https://musicbrainz.org/ws/2';
const CAA_BASE = 'https://coverartarchive.org';
const MB_TOKEN = process.env.MUSIC_BRAINZ_TOKEN || '';
const MB_USERNAME = process.env.MUSICBRAINZ_USERNAME || 'music-p2p';
const USER_AGENT = 'MusicP2P/0.1.0 (srg@example.com)';
const RATE_LIMIT_MS = 1100;
const MAX_RETRIES = 1;
const RETRY_BASE_DELAY_MS = 500;

let lastRequestTime = 0;

async function rateLimit(): Promise<void> {
  const now = Date.now();
  const elapsed = now - lastRequestTime;
  if (elapsed < RATE_LIMIT_MS) {
    await new Promise((r) => setTimeout(r, RATE_LIMIT_MS - elapsed));
  }
  lastRequestTime = Date.now();
}

export function isRetryableError(error: unknown): boolean {
  if (error instanceof AxiosError) {
    const status = error.response?.status;
    if (status === 503 || status === 429 || status === 502) return true;
    if (!error.response && error.code === 'ECONNABORTED') return true;
    if (!error.response && error.code === 'ERR_NETWORK') return true;
    // Transient TLS/socket resets (common on flaky networks) — retry these too
    if (!error.response && (error.code === 'ECONNRESET' || error.code === 'ETIMEDOUT' || error.code === 'EPIPE')) return true;
  }
  return false;
}

async function withRetry<T>(fn: () => Promise<T>, attempt = 0): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (attempt < MAX_RETRIES && isRetryableError(error)) {
      const delay = RETRY_BASE_DELAY_MS * Math.pow(2, attempt);
      console.warn(`MusicBrainz retry ${attempt + 1}/${MAX_RETRIES} after ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
      return withRetry(fn, attempt + 1);
    }
    throw error;
  }
}

function digestAuth(
  username: string,
  password: string,
  method: string,
  uri: string,
  wwwAuthHeader: string
): string {
  const params: Record<string, string> = {};
  for (const part of wwwAuthHeader.replace(/^Digest /i, '').split(', ')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim().replace(/^"(.*)"$/, '$1');
    params[key] = val;
  }

  const realm = params.realm || 'musicbrainz.org';
  const nonce = params.nonce || '';
  const opaque = params.opaque || '';
  const algo = params.algorithm || 'MD5';

  const ha1 = crypto
    .createHash('md5')
    .update(`${username}:${realm}:${password}`)
    .digest('hex');

  const ha2 = crypto
    .createHash('md5')
    .update(`${method}:${uri}`)
    .digest('hex');

  const response = crypto
    .createHash('md5')
    .update(`${ha1}:${nonce}:${ha2}`)
    .digest('hex');

  let header = `Digest username="${username}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"`;
  if (opaque) header += `, opaque="${opaque}"`;
  if (algo !== 'MD5') header += `, algorithm=${algo}`;
  return header;
}

function createClient(): AxiosInstance {
  const client = axios.create({
    baseURL: MB_BASE,
    timeout: 15000,
    headers: {
      'User-Agent': USER_AGENT,
      'Accept': 'application/json',
    },
  });

  client.interceptors.request.use(async (config) => {
    await rateLimit();
    return config;
  });

  client.interceptors.response.use(
    (response) => response,
    async (error) => {
      const config = error.config;
      if (!config) return Promise.reject(error);

      const retryCount = (config as any)._retryCount || 0;
      (config as any)._retryCount = retryCount + 1;

      if (error.response?.status === 401 && MB_TOKEN) {
        const wwwAuth = error.response.headers['www-authenticate'];
        if (wwwAuth) {
          const method = config.method?.toUpperCase() || 'GET';
          const uri = new URL(config.url || '', MB_BASE).pathname + (config.params ? '?' + new URLSearchParams(config.params).toString() : '');
          const authHeader = digestAuth(MB_USERNAME, MB_TOKEN, method, uri, wwwAuth);
          config.headers['Authorization'] = authHeader;
          (config as any)._retryCount = 0;
          return client.request(config);
        }
      }

      if (retryCount < MAX_RETRIES && isRetryableError(error)) {
        const delay = RETRY_BASE_DELAY_MS * Math.pow(2, retryCount);
        console.warn(`MusicBrainz retry ${retryCount + 1}/${MAX_RETRIES} after ${delay}ms`);
        await new Promise((r) => setTimeout(r, delay));
        return client.request(config);
      }

      return Promise.reject(error);
    }
  );

  return client;
}

const client = createClient();

interface MusicBrainzSearchResponse {
  created?: string;
  count?: number;
  offset?: number;
  artists?: any[];
  releases?: any[];
  recordings?: any[];
  'release-groups'?: any[];
}

interface MusicBrainzLookupResponse {
  id: string;
  name?: string;
  'sort-name'?: string;
  type?: string;
  aliases?: { name: string }[];
  'real-name'?: string;
  area?: any;
  'begin-area'?: any;
  releases?: any[];
  'release-groups'?: any[];
  recordings?: any[];
  media?: any[];
  relations?: any[];
  tags?: { name: string; count: number }[];
  disambiguation?: string;
  'life-span'?: { begin?: string; ended?: boolean };
}

function extractMbid(idOrUrl: string): string {
  const uuidMatch = idOrUrl.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  );
  return uuidMatch ? uuidMatch[0] : idOrUrl;
}

 async function fetchCoverArt(mbid: string): Promise<string | undefined> {
  try {
    const resp = await axios.get(`${CAA_BASE}/release/${mbid}/front-250`, {
      timeout: 5000,
      maxRedirects: 0,
      validateStatus: (s) => s < 400 || s === 302 || s === 307,
    });
    if ((resp.status === 302 || resp.status === 307) && resp.headers.location) {
      return resp.headers.location;
    }
    if (resp.status === 200) {
      return `${CAA_BASE}/release/${mbid}/front-250`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function fetchReleaseGroupCoverArt(groupMbid: string): Promise<string | undefined> {
  try {
    const resp = await axios.get(`${CAA_BASE}/release-group/${groupMbid}/front-250`, {
      timeout: 5000,
      maxRedirects: 0,
      validateStatus: (s) => s < 400 || s === 302 || s === 307,
    });
    if ((resp.status === 302 || resp.status === 307) && resp.headers.location) {
      return resp.headers.location;
    }
    if (resp.status === 200) {
      return `${CAA_BASE}/release-group/${groupMbid}/front-250`;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

async function fetchArtistCoverArt(artistMbid: string): Promise<string | undefined> {
  try {
    const resp = await client.get('/release/', {
      params: {
        artist: artistMbid,
        limit: 1,
        order: 'popularity',
        fmt: 'json',
      },
    });
    const releases = resp.data.releases || [];
    if (releases.length > 0) {
      return fetchCoverArt(releases[0].id);
    }
    return undefined;
  } catch {
    return undefined;
  }
}

const musicbrainzService: MetadataProvider = {
  getProviderName: () => 'musicbrainz',

  searchMusic: async (query: string): Promise<SearchResult> => {
    const tracks: TrackSearchResult[] = [];
    const artists: MusicResult[] = [];
    const albums: MusicResult[] = [];

    try {
      const [artistsResp, releasesResp, recordingsResp] = await Promise.allSettled([
        client.get<MusicBrainzSearchResponse>('/artist/', {
          params: { query: `artist:"${query}"`, limit: 5, fmt: 'json' },
        }),
        client.get<MusicBrainzSearchResponse>('/release/', {
          params: {
            query: `release:"${query}" OR artist:"${query}"`,
            limit: 15,
            fmt: 'json',
            inc: 'artist-credits',
          },
        }),
        client.get<MusicBrainzSearchResponse>('/recording/', {
          params: { query: `recording:"${query}"`, limit: 10, fmt: 'json', includes: ['artists', 'releases'] },
        }),
      ]);

      if (recordingsResp.status === 'fulfilled') {
        const recordings = recordingsResp.value.data.recordings || [];
        for (const rec of recordings.slice(0, 10)) {
          const artist = rec['artist-credit']?.[0]?.name || 'Unknown';
          const artistId = rec['artist-credit']?.[0]?.artist?.id || '';
          const release = rec['releases']?.[0];
          if (!release) continue;

          const imageUrl = await fetchCoverArt(release.id).catch(() => undefined);

          tracks.push({
            id: rec.id,
            title: rec.title || 'Unknown',
            albumId: release.id,
            albumTitle: release.title || '',
            albumImageUrl: imageUrl,
            artistName: artist,
            artistId,
            position: rec['track-number'] || 0,
            duration: rec.length ? formatDuration(rec.length) : undefined,
            musicbrainzId: rec.id,
            source: 'musicbrainz',
          });
        }
      }

      if (artistsResp.status === 'fulfilled') {
        const artistData = artistsResp.value.data.artists || [];
        for (const a of artistData.slice(0, 5)) {
          const coverArt = await fetchArtistCoverArt(a.id).catch(() => undefined);
          artists.push({
            type: 'artist',
            id: a.id,
            name: a.name || a['sort-name'] || 'Unknown',
            coverArt,
            source: 'musicbrainz',
            musicbrainzId: a.id,
          });
        }
      }

      if (releasesResp.status === 'fulfilled') {
        const releases = releasesResp.value.data.releases || [];
        const seen = new Set<string>();
        for (const r of releases) {
          const artistName = r['artist-credit']?.[0]?.name || r['artist-credit']?.[0]?.artist?.name || 'Unknown';
          const artistMbid = r['artist-credit']?.[0]?.artist?.id || '';
          const key = `${artistName}-${r.title}`;
          if (seen.has(key)) continue;
          seen.add(key);

          const imageUrl = await fetchCoverArt(r.id).catch(() => undefined);

          albums.push({
            type: 'album',
            id: r.id,
            name: r.title,
            artist: artistName,
            artistId: artistMbid,
            year: r.date?.slice(0, 4),
            format: r['release-group']?.['primary-type'],
            label: r['label-info']?.[0]?.label?.name,
            coverArt: imageUrl,
            source: 'musicbrainz',
            musicbrainzId: r.id,
          });
        }
      }
    } catch {
      // Return empty results on error
    }

    return { query, tracks, artists, albums, source: 'musicbrainz' };
  },

  getArtist: async (artistId: string): Promise<Artist | null> => {
    const mbid = extractMbid(artistId);
    const db = getDb();
    const cached = db
      .select()
      .from(schema.artists)
      .where(eq(schema.artists.musicbrainzId, mbid))
      .get();

    if (cached) {
      let albums = await getArtistAlbumsFromDb(mbid);
      // Fetch from API if no albums cached, or if none of them have tracks
      if (albums.length === 0 || !albums.some((a) => a.tracklist.length > 0)) {
        const apiAlbums = await getArtistAlbumsFromApi(mbid);
        if (apiAlbums.length > albums.length) albums = apiAlbums;
      }

      let imageUrl = cached.imageUrl;
      if (!imageUrl && albums.length > 0 && albums[0].imageUrl) {
        imageUrl = albums[0].imageUrl;
        db.update(schema.artists).set({ imageUrl }).where(eq(schema.artists.musicbrainzId, mbid)).run();
      }

      return {
        id: cached.musicbrainzId || cached.id,
        name: cached.name,
        source: 'musicbrainz',
        aliases: cached.aliases ? JSON.parse(cached.aliases) : undefined,
        realName: cached.realName || undefined,
        imageUrl: imageUrl || undefined,
        musicbrainzId: cached.musicbrainzId || undefined,
        discography: albums,
      };
    }

    try {
      const data = await client.get<MusicBrainzLookupResponse>(`/artist/${mbid}`, {
        params: {
          fmt: 'json',
          inc: 'aliases+release-groups+tags+artist-rels',
        },
      });

      const artist = data.data;
      const aliases = artist.aliases?.map((a: any) => a.name) || [];

      let imageUrl: string | undefined;
      try {
        imageUrl = await fetchArtistCoverArt(mbid);
      } catch { /* ignore */ }

      db.insert(schema.artists).values({
        id: mbid,
        name: artist.name || artist['sort-name'] || 'Unknown',
        aliases: JSON.stringify(aliases),
        realName: artist.disambiguation || null,
        imageUrl: imageUrl || null,
        musicbrainzId: mbid,
        source: 'musicbrainz',
      }).onConflictDoUpdate({
        target: schema.artists.id,
        set: {
          name: artist.name || artist['sort-name'] || 'Unknown',
          aliases: JSON.stringify(aliases),
          realName: artist.disambiguation || null,
          imageUrl: imageUrl || null,
          musicbrainzId: mbid,
          source: 'musicbrainz',
        },
      }).run();

      const albums = await getArtistAlbumsFromApi(mbid);
      return {
        id: mbid,
        name: artist.name || 'Unknown',
        source: 'musicbrainz',
        aliases,
        realName: artist.disambiguation,
        imageUrl,
        musicbrainzId: mbid,
        discography: albums,
      };
    } catch {
      return null;
    }
  },

  getAlbum: async (albumId: string): Promise<Album | null> => {
    return fetchAlbumById(albumId);
  },
};

async function getArtistAlbumsFromDb(artistMbid: string): Promise<Album[]> {
  const db = getDb();
  const rows = db
    .select()
    .from(schema.albums)
    .where(eq(schema.albums.artistId, artistMbid))
    .orderBy(asc(schema.albums.year))
    .all();

  if (rows.length === 0) {
    const byMusicbrainz = db
      .select()
      .from(schema.albums)
      .where(eq(schema.albums.musicbrainzId, artistMbid))
      .orderBy(asc(schema.albums.year))
      .all();
    if (byMusicbrainz.length > 0) return byMusicbrainz.map(rowToAlbum);
  }

  return rows.map(rowToAlbum);
}

function rowToAlbum(row: typeof schema.albums.$inferSelect): Album {
  return {
    id: row.id,
    title: row.title,
    source: 'musicbrainz',
    artist: row.artistName,
    artistId: row.artistId,
    year: row.year || undefined,
    format: row.format || undefined,
    label: row.label || undefined,
    imageUrl: row.imageUrl || undefined,
    musicbrainzId: row.musicbrainzId || undefined,
    discogsId: row.discogsId || undefined,
    barcode: row.barcode || undefined,
    tracklist: getTracksForAlbum(row.id),
  };
}

function getTracksForAlbum(albumId: string): Track[] {
  const db = getDb();
  const rows = db
    .select()
    .from(schema.tracks)
    .where(eq(schema.tracks.albumId, albumId))
    .orderBy(asc(schema.tracks.position))
    .all();

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    position: row.position,
    duration: row.duration || undefined,
    type_: 'track',
    magnetUri: row.magnetUri || undefined,
    torrentHash: row.torrentHash || undefined,
  }));
}

async function getArtistAlbumsFromApi(artistMbid: string): Promise<Album[]> {
  const db = getDb();

  try {
    const rgResp = await client.get<MusicBrainzLookupResponse>(
      `/release-group?artist=${artistMbid}`,
      {
        params: {
          fmt: 'json',
          limit: 20,
          type: 'album|ep|single',
          inc: 'artist-credits',
        },
      }
    );

    const groups = rgResp.data['release-groups'] || [];
    const albums: Album[] = [];

    for (const group of groups) {
      const artistName = group['artist-credit']?.[0]?.name || 'Unknown';
      const imageUrl = await fetchReleaseGroupCoverArt(group.id).catch(() => undefined);

      if (artistMbid) {
        db.insert(schema.artists).values({
          id: artistMbid,
          name: artistName,
          musicbrainzId: artistMbid,
          source: 'musicbrainz',
        }).onConflictDoNothing().run();
      }

      db.insert(schema.albums).values({
        id: group.id,
        title: group.title,
        artistId: artistMbid,
        artistName,
        year: group['first-release-date']?.slice(0, 4) || null,
        format: group['primary-type'] || null,
        imageUrl: imageUrl || null,
        musicbrainzId: group.id,
        source: 'musicbrainz',
      }).onConflictDoUpdate({
        target: schema.albums.id,
        set: {
          title: group.title,
          artistId: artistMbid,
          artistName,
          year: group['first-release-date']?.slice(0, 4) || null,
          format: group['primary-type'] || null,
          imageUrl: imageUrl || null,
          musicbrainzId: group.id,
          source: 'musicbrainz',
        },
      }).run();

      albums.push({
        id: group.id,
        title: group.title,
        source: 'musicbrainz',
        artist: artistName,
        artistId: artistMbid,
        year: group['first-release-date']?.slice(0, 4),
        format: group['primary-type'],
        imageUrl,
        musicbrainzId: group.id,
        tracklist: getTracksForAlbum(group.id),
      });
    }

    albums.sort((a, b) => {
      const yearA = a.year ? parseInt(a.year) : 9999;
      const yearB = b.year ? parseInt(b.year) : 9999;
      return yearA - yearB;
    });

    return albums;
  } catch {
    return [];
  }
}

async function fetchAlbumById(albumId: string): Promise<Album | null> {
  const mbid = extractMbid(albumId);
  const db = getDb();

  const cached = db
    .select()
    .from(schema.albums)
    .where(eq(schema.albums.id, mbid))
    .get();

  if (cached) {
    const tracks = getTracksForAlbum(mbid);
    if (tracks.length > 0 && cached.artistName !== 'Unknown' && cached.imageUrl) {
      const album = rowToAlbum(cached);
      album.tracklist = tracks;
      return album;
    }
  }

  // Try as release-group first (album IDs are release-group IDs)
  try {
    await rateLimit();
    const rgResp = await axios.get(`${MB_BASE}/release-group/${mbid}`, {
      params: {
        fmt: 'json',
        inc: 'artist-credits+releases',
      },
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
      },
      timeout: 8000,
    });

    const rg = rgResp.data;
    if (rg.title) {
      const artistCredit = rg['artist-credit']?.[0];
      const artistName = artistCredit?.name || artistCredit?.artist?.name || 'Unknown';
      const artistMbid = artistCredit?.artist?.id || '';

      const coverArt = await fetchReleaseGroupCoverArt(mbid);

      if (artistMbid) {
        db.insert(schema.artists).values({
          id: artistMbid,
          name: artistName,
          musicbrainzId: artistMbid,
          source: 'musicbrainz',
        }).onConflictDoNothing().run();
      }

      db.insert(schema.albums).values({
        id: mbid,
        title: rg.title,
        artistId: artistMbid,
        artistName,
        year: rg['first-release-date']?.slice(0, 4) || null,
        format: rg['primary-type'] || null,
        imageUrl: coverArt || null,
        musicbrainzId: mbid,
        source: 'musicbrainz',
      }).onConflictDoUpdate({
        target: schema.albums.id,
        set: {
          title: rg.title,
          artistId: artistMbid,
          artistName,
          year: rg['first-release-date']?.slice(0, 4) || null,
          format: rg['primary-type'] || null,
          imageUrl: coverArt || null,
          musicbrainzId: mbid,
          source: 'musicbrainz',
        },
      }).run();

      // Find a release from the group to get tracks
      const releases = rg.releases || [];
      let releaseId = releases.length > 0 ? releases[0].id : null;

      // If no releases in the response, fetch them separately
      if (!releaseId) {
        try {
          await rateLimit();
          const relResp = await axios.get(`${MB_BASE}/release`, {
            params: {
              'release-group': mbid,
              limit: 1,
              fmt: 'json',
            },
            headers: {
              'User-Agent': USER_AGENT,
              'Accept': 'application/json',
            },
            timeout: 8000,
          });
          const rels = relResp.data.releases || [];
          if (rels.length > 0) releaseId = rels[0].id;
        } catch { /* ignore */ }
      }

      const tracks: Track[] = [];
      if (releaseId) {
        try {
          await rateLimit();
          const relResp = await axios.get(`${MB_BASE}/release/${releaseId}`, {
            params: {
              fmt: 'json',
              inc: 'recordings+media+artist-credits',
            },
            headers: {
              'User-Agent': USER_AGENT,
              'Accept': 'application/json',
            },
            timeout: 8000,
          });

          const release = relResp.data;
          const media = release.media || [];
          let position = 0;

          for (const medium of media) {
            const recordingTracks = medium.tracks || medium['track-list'] || [];
            if (Array.isArray(recordingTracks)) {
              for (const t of recordingTracks) {
                position++;
                const recording = t.recording || t;
                const trackId = `${mbid}-${position}`;

                db.insert(schema.tracks).values({
                  id: trackId,
                  title: recording.title || 'Unknown',
                  albumId: mbid,
                  position,
                  duration: recording.length ? formatDuration(recording.length) : null,
                  musicbrainzId: recording.id || null,
                  source: 'musicbrainz',
                }).onConflictDoNothing().run();

                tracks.push({
                  id: trackId,
                  title: recording.title || 'Unknown',
                  position,
                  duration: recording.length ? formatDuration(recording.length) : undefined,
                  type_: 'track',
                  source: 'musicbrainz',
                  musicbrainzId: recording.id || undefined,
                });
              }
            }
          }
        } catch { /* ignore track fetch failures */ }
      }

      return {
        id: mbid,
        title: rg.title,
        source: 'musicbrainz',
        artist: artistName,
        artistId: artistMbid,
        year: rg['first-release-date']?.slice(0, 4),
        format: rg['primary-type'],
        imageUrl: coverArt,
        musicbrainzId: mbid,
        tracklist: tracks,
      };
    }
  } catch { /* fall through to try as release ID */ }

  // Try as a direct release ID
  try {
    await rateLimit();
    const resp = await axios.get(`${MB_BASE}/release/${mbid}`, {
      params: {
        fmt: 'json',
        inc: 'artists+labels+recordings+media+artist-credits+tags',
      },
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/json',
      },
      timeout: 8000,
    });

    const release = resp.data;
    if (!release.title) {
      const tracks = getTracksForAlbum(mbid);
      if (tracks.length > 0 && cached) return rowToAlbum(cached);
      return null;
    }

    const artistCredit = release['artist-credit']?.[0];
    const artistName = artistCredit?.name || artistCredit?.artist?.name || 'Unknown';
    const artistMbid = artistCredit?.artist?.id || '';

    const coverArt = await fetchCoverArt(mbid);

    if (artistMbid) {
      db.insert(schema.artists).values({
        id: artistMbid,
        name: artistName,
        musicbrainzId: artistMbid,
        source: 'musicbrainz',
      }).onConflictDoNothing().run();
    }

    db.insert(schema.albums).values({
      id: mbid,
      title: release.title || 'Unknown',
      artistId: artistMbid,
      artistName,
      year: release.date?.slice(0, 4) || null,
      format: release['release-group']?.['primary-type'] || null,
      label: release['label-info']?.[0]?.label?.name || null,
      imageUrl: coverArt || null,
      barcode: release.barcode || null,
      musicbrainzId: mbid,
      source: 'musicbrainz',
    }).onConflictDoUpdate({
      target: schema.albums.id,
      set: {
        title: release.title || 'Unknown',
        artistId: artistMbid,
        artistName,
        year: release.date?.slice(0, 4) || null,
        format: release['release-group']?.['primary-type'] || null,
        label: release['label-info']?.[0]?.label?.name || null,
        imageUrl: coverArt || null,
        barcode: release.barcode || null,
        musicbrainzId: mbid,
        source: 'musicbrainz',
      },
    }).run();

    const tracks: Track[] = [];
    const media = release.media || [];
    let position = 0;

    for (const medium of media) {
      const recordingTracks = medium.tracks || medium['track-list'] || [];
      if (Array.isArray(recordingTracks)) {
        for (const t of recordingTracks) {
          position++;
          const recording = t.recording || t;
          const trackId = `${mbid}-${position}`;

          db.insert(schema.tracks).values({
            id: trackId,
            title: recording.title || 'Unknown',
            albumId: mbid,
            position,
            duration: recording.length ? formatDuration(recording.length) : null,
            musicbrainzId: recording.id || null,
            source: 'musicbrainz',
          }).onConflictDoNothing().run();

          tracks.push({
            id: trackId,
            title: recording.title || 'Unknown',
            position,
            duration: recording.length ? formatDuration(recording.length) : undefined,
            type_: 'track',
            source: 'musicbrainz',
            musicbrainzId: recording.id || undefined,
          });
        }
      }
    }

    return {
      id: mbid,
      title: release.title || 'Unknown',
      source: 'musicbrainz',
      artist: artistName,
      artistId: artistMbid,
      year: release.date?.slice(0, 4),
      format: release['release-group']?.['primary-type'],
      label: release['label-info']?.[0]?.label?.name,
      imageUrl: coverArt,
      barcode: release.barcode,
      musicbrainzId: mbid,
      tracklist: tracks,
    };
  } catch {
    const tracks = getTracksForAlbum(mbid);
    if (tracks.length > 0 && cached) return rowToAlbum(cached);
    return null;
  }
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export { musicbrainzService };
