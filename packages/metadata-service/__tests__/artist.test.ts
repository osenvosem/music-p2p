import { describe, it, expect, vi } from 'vitest';
import { mapDiscographyRow, categorizeReleaseGroup, getArtist } from '../src/artist.js';
import { getAlbum } from '../src/album.js';
import { getPool } from '../src/db.js';
import { resolveReleaseGroupCover } from '../src/coverArt.js';
import { mountRoutes } from '../src/app.js';

vi.mock('../src/db.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/db.js')>();
  return {
    ...actual,
    getPool: vi.fn(),
  };
});

vi.mock('../src/coverArt.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/coverArt.js')>();
  return {
    ...actual,
    resolveReleaseGroupCover: vi.fn(),
  };
});

const ARTIST_GID = '83d91898-7763-47d7-b03b-b92132375c47';
const DSOTM_GID = 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f';
const MLOR_GID = 'd4f8e9a2-0b1c-4d2e-8f3a-4b5c6d7e8f9a';
const MISSING_GID = '00000000-0000-4000-8000-000000000000';

const artistRow = {
  id: 1,
  gid: ARTIST_GID,
  name: 'Pink Floyd',
  sort_name: 'Pink Floyd',
  comment: 'English rock band',
};

const discRow1973 = {
  id: 1,
  gid: DSOTM_GID,
  name: 'The Dark Side of the Moon',
  artist_name: 'Pink Floyd',
  artist_id: ARTIST_GID,
  first_release_date_year: 1973,
  first_release_date_month: 3,
  first_release_date_day: 1,
  has_cover: true,
  primary_type: 'Album',
  secondary_types: null,
};

const discRow1987 = {
  id: 2,
  gid: MLOR_GID,
  name: 'A Momentary Lapse of Reason',
  artist_name: 'Pink Floyd',
  artist_id: ARTIST_GID,
  first_release_date_year: 1987,
  first_release_date_month: 9,
  first_release_date_day: 7,
  has_cover: true,
  primary_type: 'Album',
  secondary_types: null,
};

const discRowNoYear = {
  ...discRow1973,
  first_release_date_year: null,
  first_release_date_month: null,
  first_release_date_day: null,
};

type Pool = ReturnType<ReturnType<typeof vi.fn>>;

function fakePool(rowsByPattern: Record<string, unknown[]>): Pool {
  return {
    query: vi.fn(async (sql: string) => {
      for (const [pattern, rows] of Object.entries(rowsByPattern)) {
        if (sql.includes(pattern)) return { rows };
      }
      return { rows: [] };
    }),
  };
}

function mockPool(pool: Pool): void {
  (getPool as ReturnType<typeof vi.fn>).mockReturnValue(pool);
}

describe('categorizeReleaseGroup', () => {
  it('maps secondary type over primary (Live wins over Album)', () => {
    expect(categorizeReleaseGroup('Album', ['Live'])).toBe('live');
  });

  it('maps primary type when no secondary type exists', () => {
    expect(categorizeReleaseGroup('Album', [])).toBe('album');
    expect(categorizeReleaseGroup('EP', [])).toBe('ep');
    expect(categorizeReleaseGroup('Single', [])).toBe('single');
    expect(categorizeReleaseGroup('Soundtrack', [])).toBe('soundtrack');
    expect(categorizeReleaseGroup('Broadcast', [])).toBe('broadcast');
  });

  it('resolves multi-secondary priority (Live over Compilation)', () => {
    expect(categorizeReleaseGroup('Album', ['Compilation', 'Live'])).toBe('live');
  });

  it('maps remaining secondary types to their slugs', () => {
    expect(categorizeReleaseGroup('Album', ['Compilation'])).toBe('compilation');
    expect(categorizeReleaseGroup('Album', ['Remix'])).toBe('remix');
    expect(categorizeReleaseGroup('Album', ['DJ-mix'])).toBe('djmix');
    expect(categorizeReleaseGroup('Album', ['Mixtape/Street'])).toBe('mixtape');
    expect(categorizeReleaseGroup('Album', ['Demo'])).toBe('demo');
    expect(categorizeReleaseGroup('Album', ['Spokenword'])).toBe('spokenword');
    expect(categorizeReleaseGroup('Album', ['Interview'])).toBe('interview');
    expect(categorizeReleaseGroup('Album', ['Audiobook'])).toBe('audiobook');
  });

  it('maps Audio drama and Field recording secondary types to other', () => {
    expect(categorizeReleaseGroup('Album', ['Audio drama'])).toBe('other');
    expect(categorizeReleaseGroup('Album', ['Field recording'])).toBe('other');
  });

  it('maps untagged release groups to other', () => {
    expect(categorizeReleaseGroup(null, [])).toBe('other');
  });

  it('maps MB explicit Other type to other', () => {
    expect(categorizeReleaseGroup('Other', [])).toBe('other');
  });

  it('maps unknown primary types to other', () => {
    expect(categorizeReleaseGroup('Bogus', [])).toBe('other');
  });
});

describe('mapDiscographyRow', () => {
  it('maps a release_group row to an Album discography entry', () => {
    const a = mapDiscographyRow(discRow1973);
    expect(a.id).toBe(DSOTM_GID);
    expect(a.title).toBe('The Dark Side of the Moon');
    expect(a.artist).toBe('Pink Floyd');
    expect(a.artistId).toBe(ARTIST_GID);
    expect(a.year).toBe('1973');
    expect(a.tracklist).toEqual([]);
    expect(a.source).toBe('musicbrainz');
    expect(a.imageUrl).toBe(`/cover-art/release-group/${DSOTM_GID}/250`);
    expect(a.type).toBe('album');
  });

  it('maps a live secondary type into the live slug', () => {
    const a = mapDiscographyRow({
      ...discRow1973,
      secondary_types: 'Live',
    });
    expect(a.type).toBe('live');
  });

  it('maps multi-secondary input via priority order', () => {
    const a = mapDiscographyRow({
      ...discRow1973,
      secondary_types: 'Compilation,Live',
    });
    expect(a.type).toBe('live');
  });

  it('omits year when first_release_date_year is null', () => {
    expect(mapDiscographyRow(discRowNoYear).year).toBeUndefined();
  });
});

describe('getArtist (pool mocked)', () => {
  beforeEach(() => {
    vi.mocked(resolveReleaseGroupCover).mockReset();
  });

  it('returns artist with aliases and year-then-title sorted discography', async () => {
    const pool = fakePool({
      'FROM musicbrainz.artist ': [artistRow],
      'FROM musicbrainz.artist_alias': [{ name: 'The Pink Floyd' }, { name: 'PF' }],
      'FROM musicbrainz.artist_tag': [
        { name: 'Progressive rock' },
        { name: 'Psychedelic rock' },
        { name: 'Rock' },
      ],
      'FROM musicbrainz.release_group': [discRow1987, discRow1973],
    });
    mockPool(pool);

    const artist = await getArtist(ARTIST_GID);

    expect(artist).not.toBeNull();
    expect(artist!.id).toBe(ARTIST_GID);
    expect(artist!.name).toBe('Pink Floyd');
    expect(artist!.source).toBe('musicbrainz');
    expect(artist!.aliases).toEqual(['The Pink Floyd', 'PF']);
    expect(artist!.genres).toEqual(['Progressive rock', 'Psychedelic rock', 'Rock']);

    expect(artist!.discography!.map((a) => a.year)).toEqual(['1973', '1987']);
    expect(artist!.discography![0].title).toBe('The Dark Side of the Moon');

    // artist image = cover of the first covered studio album in the discography
    expect(artist!.imageUrl).toBe(`/cover-art/release-group/${DSOTM_GID}/250`);

    // parameterized: the gid is bound as a param, never spliced into SQL
    const allCalls = pool.query.mock.calls;
    expect(allCalls.length).toBeGreaterThan(0);
    for (const [sql] of allCalls) {
      expect(String(sql)).not.toContain(ARTIST_GID);
    }
    expect(allCalls.map(([, params]) => params).flat()).toContain(ARTIST_GID);
  });

  it('uses the first studio album cover as the artist image', async () => {
    const pool = fakePool({
      'FROM musicbrainz.artist ': [artistRow],
      'FROM musicbrainz.artist_alias': [],
      'FROM musicbrainz.release_group': [discRow1973], // has_cover: true, type album
    });
    mockPool(pool);

    const artist = await getArtist(ARTIST_GID);
    expect(artist!.imageUrl).toBe(`/cover-art/release-group/${DSOTM_GID}/250`);
  });

  it('prefers a studio album over an earlier non-studio album with a cover', async () => {
    const pool = fakePool({
      'FROM musicbrainz.artist ': [artistRow],
      'FROM musicbrainz.artist_alias': [],
      'FROM musicbrainz.release_group': [
        { ...discRow1973, gid: MLOR_GID, name: 'A Momentary Lapse of Reason', first_release_date_year: 1970, primary_type: 'Live' }, // has_cover but not studio
        discRow1973, // studio, 1973
      ],
    });
    mockPool(pool);

    const artist = await getArtist(ARTIST_GID);
    expect(artist!.imageUrl).toBe(`/cover-art/release-group/${DSOTM_GID}/250`);
  });

  it('leaves imageUrl undefined when no discography album has a cover', async () => {
    mockPool(
      fakePool({
        'FROM musicbrainz.artist ': [artistRow],
        'FROM musicbrainz.artist_alias': [],
        'FROM musicbrainz.release_group': [{ ...discRow1973, has_cover: false }],
      })
    );
    const artist = await getArtist(ARTIST_GID);
    expect(artist!.imageUrl).toBeUndefined();
  });

  it('returns null when the artist gid is not found', async () => {
    mockPool(
      fakePool({
        'FROM musicbrainz.artist ': [],
        'FROM musicbrainz.artist_alias': [],
        'FROM musicbrainz.release_group': [],
      })
    );
    expect(await getArtist(ARTIST_GID)).toBeNull();
  });

  it('leaves genres empty when the artist has no genre tags', async () => {
    mockPool(
      fakePool({
        'FROM musicbrainz.artist ': [artistRow],
        'FROM musicbrainz.artist_alias': [],
        'FROM musicbrainz.artist_tag': [],
        'FROM musicbrainz.release_group': [discRow1973],
      })
    );
    const artist = await getArtist(ARTIST_GID);
    expect(artist!.genres).toEqual([]);
  });
});

describe('getAlbum (pool mocked)', () => {
  const rgRow = {
    id: 1,
    gid: DSOTM_GID,
    name: 'The Dark Side of the Moon',
    artist_name: 'Pink Floyd',
    artist_id: ARTIST_GID,
    first_release_date_year: 1973,
    first_release_date_month: 3,
    first_release_date_day: 1,
    has_cover: true,
  };

  it('returns album with tracks flattened and ordered by medium then track position', async () => {
    const pool = fakePool({
      'FROM musicbrainz.release_group': [rgRow],
      'FROM musicbrainz.release rel': [{ release_id: 10 }],
      'FROM musicbrainz.medium m': [{ name: 'Digital Media' }],
      // delivered unsorted; getAlbum must order by medium_position then track_position
      'FROM musicbrainz.track t': [
        { recording_gid: 'rec-2', recording_name: 'Breathe', track_length: 163000, medium_position: 1, track_position: 2 },
        { recording_gid: 'rec-1', recording_name: 'Speak to Me', track_length: 90000, medium_position: 1, track_position: 1 },
      ],
    });
    mockPool(pool);

    const album = await getAlbum(DSOTM_GID);

    expect(album).not.toBeNull();
    expect(album!.id).toBe(DSOTM_GID);
    expect(album!.title).toBe('The Dark Side of the Moon');
    expect(album!.artist).toBe('Pink Floyd');
    expect(album!.artistId).toBe(ARTIST_GID);
    expect(album!.year).toBe('1973');
    expect(album!.format).toBe('Digital Media');
    expect(album!.source).toBe('musicbrainz');
    expect(album!.imageUrl).toBe(`/cover-art/release-group/${DSOTM_GID}/250`);

    expect(album!.tracklist).toHaveLength(2);
    expect(album!.tracklist[0]).toMatchObject({
      id: `${DSOTM_GID}-1`,
      title: 'Speak to Me',
      position: 1,
      duration: '1:30',
      type_: 'track',
      musicbrainzId: 'rec-1',
      source: 'musicbrainz',
    });
    expect(album!.tracklist[1].title).toBe('Breathe');
    expect(album!.tracklist[1].position).toBe(2);
    expect(album!.tracklist[1].duration).toBe('2:43');

    for (const [sql] of pool.query.mock.calls) {
      expect(String(sql)).not.toContain(DSOTM_GID);
    }
  });

  it('omits year when first_release_date_year is null', async () => {
    const rgNoYear = { ...rgRow, first_release_date_year: null, first_release_date_month: null, first_release_date_day: null };
    mockPool(
      fakePool({
        'FROM musicbrainz.release_group': [rgNoYear],
        'FROM musicbrainz.release rel': [],
        'FROM musicbrainz.medium m': [],
        'FROM musicbrainz.track t': [],
      })
    );
    const album = await getAlbum(DSOTM_GID);
    expect(album!.year).toBeUndefined();
  });

  it('returns an empty tracklist and no format when no official release exists', async () => {
    mockPool(
      fakePool({
        'FROM musicbrainz.release_group': [rgRow],
        'FROM musicbrainz.release rel': [],
        'FROM musicbrainz.medium m': [],
        'FROM musicbrainz.track t': [],
      })
    );
    const album = await getAlbum(DSOTM_GID);
    expect(album!.tracklist).toEqual([]);
    expect(album!.format).toBeUndefined();
  });

  it('returns null when the album gid is not found', async () => {
    mockPool(fakePool({ 'FROM musicbrainz.release_group': [] }));
    expect(await getAlbum(DSOTM_GID)).toBeNull();
  });
});

describe('artist + album routes', () => {
  function routePool(missingGid?: string): Pool {
    return {
      query: vi.fn(async (sql: string, params?: unknown[]) => {
        const first = params?.[0];
        if (missingGid && first === missingGid) return { rows: [] };
        if (sql.includes('FROM musicbrainz.artist ')) return { rows: [artistRow] };
        if (sql.includes('FROM musicbrainz.artist_alias')) return { rows: [] };
        if (sql.includes('FROM musicbrainz.artist_tag')) {
          return { rows: [{ name: 'Progressive rock' }] };
        }
        if (sql.includes('FROM musicbrainz.release_group')) return { rows: [discRow1973] };
        if (sql.includes('FROM musicbrainz.release rel')) return { rows: [{ release_id: 10 }] };
        if (sql.includes('FROM musicbrainz.medium m')) return { rows: [{ name: 'Digital Media' }] };
        if (sql.includes('FROM musicbrainz.track t')) {
          return {
            rows: [
              { recording_gid: 'rec-1', recording_name: 'Speak to Me', track_length: 90000, medium_position: 1, track_position: 1 },
            ],
          };
        }
        return { rows: [] };
      }),
    };
  }

  async function withServer(fn: (base: string) => Promise<void>): Promise<void> {
    mockPool(routePool());
    vi.mocked(resolveReleaseGroupCover).mockResolvedValue(null);
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    try {
      await fn(`http://127.0.0.1:${port}`);
    } finally {
      server.close();
    }
  }

  it('GET /api/artists/:mbid returns the mapped artist', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/artists/${ARTIST_GID}`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.name).toBe('Pink Floyd');
      expect(body.source).toBe('musicbrainz');
      expect(body.aliases).toEqual([]);
      expect(body.genres).toEqual(['Progressive rock']);
      expect(body.discography).toHaveLength(1);
      expect(body.discography[0].title).toBe('The Dark Side of the Moon');
      expect(body.discography[0].year).toBe('1973');
      expect(body.discography[0].type).toBe('album');
    });
  });

  it('GET /api/artists/:mbid returns 404 for a missing artist', async () => {
    mockPool(routePool(MISSING_GID));
    vi.mocked(resolveReleaseGroupCover).mockResolvedValue(null);
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/artists/${MISSING_GID}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Artist not found' });
    } finally {
      server.close();
    }
  });

  it('GET /api/artists/:mbid returns 400 for a malformed id', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/artists/not-a-uuid`);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Invalid artist id' });
    });
  });

  it('GET /api/artists/:mbid/albums/:albumId returns the mapped album', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/artists/${ARTIST_GID}/albums/${DSOTM_GID}`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.title).toBe('The Dark Side of the Moon');
      expect(body.artistId).toBe(ARTIST_GID);
      expect(body.year).toBe('1973');
      expect(body.tracklist).toHaveLength(1);
      expect(body.tracklist[0].title).toBe('Speak to Me');
    });
  });

  it('GET /api/albums/:albumId returns the mapped album', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/albums/${DSOTM_GID}`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.title).toBe('The Dark Side of the Moon');
      expect(body.artistId).toBe(ARTIST_GID);
      expect(body.year).toBe('1973');
      expect(body.tracklist).toHaveLength(1);
      expect(body.tracklist[0].title).toBe('Speak to Me');
    });
  });

  it('GET /api/albums/:albumId returns 404 for a missing album', async () => {
    mockPool(routePool(MISSING_GID));
    vi.mocked(resolveReleaseGroupCover).mockResolvedValue(null);
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/albums/${MISSING_GID}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Album not found' });
    } finally {
      server.close();
    }
  });

  it('GET /api/albums/:albumId returns 400 for a malformed id', async () => {
    await withServer(async (base) => {
      const res = await fetch(`${base}/api/albums/not-a-uuid`);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Invalid album id' });
    });
  });

  it('GET album returns 404 for a missing album', async () => {
    mockPool(routePool(MISSING_GID));
    vi.mocked(resolveReleaseGroupCover).mockResolvedValue(null);
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/artists/${ARTIST_GID}/albums/${MISSING_GID}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: 'Album not found' });
    } finally {
      server.close();
    }
  });

  it('returns 500 when the DB query throws', async () => {
    const pool = { query: vi.fn(async () => { throw new Error('boom'); }) };
    mockPool(pool);
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/artists/${ARTIST_GID}`);
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Failed to fetch artist' });
    } finally {
      server.close();
    }
  });
});
