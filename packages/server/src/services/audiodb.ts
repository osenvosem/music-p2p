import axios from 'axios';
import { eq, asc } from 'drizzle-orm';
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

const API_KEY = process.env.AUDIO_DB_API_KEY || '';
const BASE = `https://www.theaudiodb.com/api/v1/json/${API_KEY}`;
const USER_AGENT = 'MusicP2P/0.1.0';

function parseDuration(ms: number | string | null): string | undefined {
  if (ms == null) return undefined;
  const totalSeconds = Math.floor(Number(ms) / 1000);
  if (totalSeconds <= 0) return undefined;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function audiodbService(): MetadataProvider {
  return {
    getProviderName: () => 'audiodb',

    searchMusic: async (query: string): Promise<SearchResult> => {
      const tracks: TrackSearchResult[] = [];
      const artists: MusicResult[] = [];
      const albums: MusicResult[] = [];

      try {
        const [artistResp, albumResp, trackResp] = await Promise.allSettled([
          axios.get<{ artists?: any[] }>(`${BASE}/search.php`, {
            params: { s: query },
            headers: { 'User-Agent': USER_AGENT },
            timeout: 10000,
          }),
          axios.get<{ album?: any[] }>(`${BASE}/searchalbum.php`, {
            params: { s: query },
            headers: { 'User-Agent': USER_AGENT },
            timeout: 10000,
          }),
          axios.get<{ track?: any[] }>(`${BASE}/searchtrack.php`, {
            params: { t: query },
            headers: { 'User-Agent': USER_AGENT },
            timeout: 10000,
          }),
        ]);

        if (trackResp.status === 'fulfilled') {
          const trackData = trackResp.value.data.track || [];
          for (const t of trackData.slice(0, 10)) {
            tracks.push({
              id: String(t.idTrack),
              title: t.strTrack || 'Unknown',
              albumId: String(t.idAlbum),
              albumTitle: t.strAlbum || '',
              albumImageUrl: t.strAlbumThumb || undefined,
              artistName: t.strArtist || 'Unknown',
              artistId: t.strMusicBrainzArtistID || '',
              position: t.intTrackNumber || 0,
              duration: parseDuration(t.intDuration),
              source: 'audiodb',
            });
          }
        }

        if (artistResp.status === 'fulfilled') {
          const artistData = artistResp.value.data.artists || [];
          for (const a of artistData.slice(0, 5)) {
            artists.push({
              type: 'artist',
              id: String(a.idArtist),
              name: a.strArtist || 'Unknown',
              coverArt: a.strArtistThumb || undefined,
              source: 'audiodb',
              musicbrainzId: a.strMusicBrainzArtistID || undefined,
            });
          }
        }

        if (albumResp.status === 'fulfilled') {
          const albumData = albumResp.value.data.album || [];
          for (const a of albumData.slice(0, 15)) {
            albums.push({
              type: 'album',
              id: String(a.idAlbum),
              name: a.strAlbum || 'Unknown',
              artist: a.strArtist || undefined,
              artistId: a.idArtist ? String(a.idArtist) : undefined,
              year: a.intYearReleased?.toString(),
              format: a.strReleaseFormat || undefined,
              label: a.strLabel || undefined,
              coverArt: a.strAlbumThumb || undefined,
              source: 'audiodb',
            });
          }
        }
      } catch {
        // Return empty results on error
      }

      return { query, tracks, artists, albums, source: 'audiodb' };
    },

    getArtist: async (artistId: string): Promise<Artist | null> => {
      const db = getDb();
      const cached = db
        .select()
        .from(schema.artists)
        .where(eq(schema.artists.id, artistId))
        .get();

      if (cached) {
        const albums = await fetchDiscographyFromDb(cached.id);
        return {
          id: cached.id,
          name: cached.name,
          source: 'audiodb',
          aliases: cached.aliases ? JSON.parse(cached.aliases) : undefined,
          imageUrl: cached.imageUrl || undefined,
          musicbrainzId: cached.musicbrainzId || undefined,
          discography: albums,
        };
      }

      try {
        const resp = await axios.get<{ artists?: any[] }>(`${BASE}/artist-mb.php`, {
          params: { i: artistId },
          headers: { 'User-Agent': USER_AGENT },
          timeout: 10000,
        });

        const data = resp.data.artists?.[0];
        if (!data) return null;

        const imageUrl = data.strArtistThumb || undefined;

        db.insert(schema.artists).values({
          id: artistId,
          name: data.strArtist || 'Unknown',
          aliases: null,
          realName: null,
          imageUrl: imageUrl || null,
          musicbrainzId: artistId,
          source: 'audiodb',
        }).onConflictDoUpdate({
          target: schema.artists.id,
          set: {
            name: data.strArtist || 'Unknown',
            imageUrl: imageUrl || null,
            musicbrainzId: artistId,
            source: 'audiodb',
          },
        }).run();

        const albums = await fetchDiscographyFromApi(artistId);

        return {
          id: artistId,
          name: data.strArtist || 'Unknown',
          source: 'audiodb',
          aliases: undefined,
          imageUrl,
          musicbrainzId: artistId,
          discography: albums,
        };
      } catch {
        return null;
      }
    },

    getAlbum: async (albumId: string): Promise<Album | null> => {
      const db = getDb();
      const cached = db
        .select()
        .from(schema.albums)
        .where(eq(schema.albums.id, albumId))
        .get();

      if (cached) {
        const tracks = getTracksForAlbum(cached.id);
        if (tracks.length > 0 && cached.artistName !== 'Unknown' && cached.imageUrl) {
          const album = rowToAlbum(cached);
          album.tracklist = tracks;
          return album;
        }

        // Cached album but no tracks — AudioDB search only caches album
        // metadata, so fetch tracks by the AudioDB album id (idAlbum). The
        // album-mb.php endpoint below expects an MBID, so numeric AudioDB ids
        // must use track.php directly.
        if (/^\d+$/.test(albumId) && cached.artistName !== 'Unknown' && cached.imageUrl) {
          const tracks = await fetchTracksByAudioDbAlbum(albumId);
          if (tracks.length > 0) {
            const album = rowToAlbum(cached);
            album.tracklist = tracks;
            return album;
          }
        }
      }

      try {
        const resp = await axios.get<{ album?: any[] }>(`${BASE}/album-mb.php`, {
          params: { i: albumId },
          headers: { 'User-Agent': USER_AGENT },
          timeout: 10000,
        });

        const release = resp.data.album?.[0];
        if (!release) return null;

        const artistName = release.strArtist || 'Unknown';
        const tracks: Track[] = [];
        const audioDbAlbumId = release.idAlbum;

        if (audioDbAlbumId) {
          try {
            const trackResp = await axios.get<{ track?: any[] }>(`${BASE}/track.php`, {
              params: { m: audioDbAlbumId },
              headers: { 'User-Agent': USER_AGENT },
              timeout: 10000,
            });

            const trackData = trackResp.data.track || [];
            for (const t of trackData) {
              const pos = t.intTrackNumber || 0;
              const trackId = `${albumId}-${pos}`;

              db.insert(schema.tracks).values({
                id: trackId,
                title: t.strTrack || 'Unknown',
                albumId,
                position: pos,
                duration: parseDuration(t.intDuration),
                musicbrainzId: t.strMusicBrainzID || null,
                source: 'audiodb',
              }).onConflictDoNothing().run();

              tracks.push({
                id: trackId,
                title: t.strTrack || 'Unknown',
                position: pos,
                duration: parseDuration(t.intDuration),
                type_: 'track',
                source: 'audiodb',
                musicbrainzId: t.strMusicBrainzID || undefined,
              });
            }
          } catch {
            // Tracks are optional
          }
        }

        const coverArt = release.strAlbumThumb || undefined;

        db.insert(schema.albums).values({
          id: albumId,
          title: release.strAlbum || 'Unknown',
          artistId: release.strMusicBrainzArtistID || artistName,
          artistName,
          year: release.intYearReleased?.toString() || null,
          format: release.strReleaseFormat || null,
          label: release.strLabel || null,
          imageUrl: coverArt || null,
          musicbrainzId: albumId,
          source: 'audiodb',
        }).onConflictDoUpdate({
          target: schema.albums.id,
          set: {
            title: release.strAlbum || 'Unknown',
            artistId: release.strMusicBrainzArtistID || artistName,
            artistName,
            year: release.intYearReleased?.toString() || null,
            format: release.strReleaseFormat || null,
            label: release.strLabel || null,
            imageUrl: coverArt || null,
            musicbrainzId: albumId,
            source: 'audiodb',
          },
        }).run();

        return {
          id: albumId,
          title: release.strAlbum || 'Unknown',
          source: 'audiodb',
          artist: artistName,
          artistId: release.strMusicBrainzArtistID || '',
          year: release.intYearReleased?.toString(),
          format: release.strReleaseFormat || undefined,
          label: release.strLabel || undefined,
          imageUrl: coverArt,
          musicbrainzId: albumId,
          tracklist: tracks,
        };
      } catch {
        return null;
      }
    },
  };

  async function fetchDiscographyFromDb(artistId: string): Promise<Album[]> {
    const db = getDb();
    let rows = db
      .select()
      .from(schema.albums)
      .where(eq(schema.albums.artistId, artistId))
      .all();
    if (rows.length === 0) {
      const artist = db.select().from(schema.artists).where(eq(schema.artists.id, artistId)).get();
      if (artist) {
        rows = db
          .select()
          .from(schema.albums)
          .where(eq(schema.albums.artistName, artist.name))
          .all();
      }
    }
    return rows.map(rowToAlbum);
  }

  async function fetchDiscographyFromApi(artistId: string): Promise<Album[]> {
    try {
      const resp = await axios.get<{ album?: any[] }>(`${BASE}/discography-mb.php`, {
        params: { s: artistId },
        headers: { 'User-Agent': USER_AGENT },
        timeout: 10000,
      });

      const albums = resp.data.album || [];
      const result: Album[] = [];
      const db = getDb();

      for (const a of albums) {
        const albumId = a.idAlbum || `${artistId}-${a.strAlbum}`.replace(/\s+/g, '-');
        const coverArt = a.strAlbumThumb || undefined;

        db.insert(schema.albums).values({
          id: albumId,
          title: a.strAlbum || 'Unknown',
          artistId,
          artistName: '', // Not returned by discography-mb
          year: a.intYearReleased?.toString() || null,
          format: null,
          label: a.strLabel || null,
          imageUrl: coverArt || null,
          musicbrainzId: a.strMusicBrainzID || null,
          source: 'audiodb',
        }).onConflictDoNothing().run();

        result.push({
          id: albumId,
          title: a.strAlbum || 'Unknown',
          source: 'audiodb',
          artist: '',
          artistId,
          year: a.intYearReleased?.toString(),
          imageUrl: coverArt,
          musicbrainzId: a.strMusicBrainzID || undefined,
          tracklist: [],
        });
      }

      return result;
    } catch {
      return [];
    }
  }
}

function rowToAlbum(row: typeof schema.albums.$inferSelect): Album {
  return {
    id: row.id,
    title: row.title,
    source: 'audiodb',
    artist: row.artistName,
    artistId: row.artistId,
    year: row.year || undefined,
    format: row.format || undefined,
    label: row.label || undefined,
    imageUrl: row.imageUrl || undefined,
    musicbrainzId: row.musicbrainzId || undefined,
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
    source: 'audiodb',
    magnetUri: row.magnetUri || undefined,
    torrentHash: row.torrentHash || undefined,
    musicbrainzId: row.musicbrainzId || undefined,
  }));
}

// Fetch a full tracklist for an AudioDB album id (idAlbum) via track.php.
// Unlike album-mb.php, track.php keys off the numeric AudioDB album id, which
// is what searchalbum.php returns.
async function fetchTracksByAudioDbAlbum(albumId: string): Promise<Track[]> {
  try {
    const trackResp = await axios.get<{ track?: any[] }>(`${BASE}/track.php`, {
      params: { m: albumId },
      headers: { 'User-Agent': USER_AGENT },
      timeout: 10000,
    });

    const trackData = trackResp.data.track || [];
    const db = getDb();
    const tracks: Track[] = [];

    for (const t of trackData) {
      const pos = t.intTrackNumber || 0;
      const trackId = `${albumId}-${pos}`;

      db.insert(schema.tracks).values({
        id: trackId,
        title: t.strTrack || 'Unknown',
        albumId,
        position: pos,
        duration: parseDuration(t.intDuration),
        musicbrainzId: t.strMusicBrainzID || null,
        source: 'audiodb',
      }).onConflictDoNothing().run();

      tracks.push({
        id: trackId,
        title: t.strTrack || 'Unknown',
        position: pos,
        duration: parseDuration(t.intDuration),
        type_: 'track',
        source: 'audiodb',
        musicbrainzId: t.strMusicBrainzID || undefined,
      });
    }

    return tracks;
  } catch {
    return [];
  }
}

const audioDbService = audiodbService();

export { audioDbService };
