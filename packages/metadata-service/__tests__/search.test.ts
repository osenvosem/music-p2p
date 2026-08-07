import { describe, it, expect, vi } from 'vitest';
import { mountRoutes } from '../src/app.js';
import { getPool } from '../src/db.js';
import { searchMusic } from '../src/search.js';

vi.mock('../src/db.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/db.js')>();
  return {
    ...actual,
    getPool: vi.fn(),
  };
});

const artistRow = {
  id: 1, gid: '83d91898-7763-47d7-b03b-b92132375c47',
  name: 'Pink Floyd', sort_name: 'Pink Floyd',
  begin_date_year: 1965, comment: 'English rock band',
};

const albumRow = {
  id: 1, gid: 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f',
  name: 'The Dark Side of the Moon', artist_name: 'Pink Floyd', artist_id: '83d91898-7763-47d7-b03b-b92132375c47',
  first_release_date_year: 1973, first_release_date_month: 3, first_release_date_day: 1,
};

const albumRowNoYear = {
  ...albumRow,
  first_release_date_year: null, first_release_date_month: null, first_release_date_day: null,
};

const trackRow = {
  recording_gid: 'rec-gid', recording_name: 'Money',
  position: 6, track_length: 383000,
  rg_gid: 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f',
  rg_name: 'The Dark Side of the Moon',
  artist_name: 'Pink Floyd', artist_id: '83d91898-7763-47d7-b03b-b92132375c47',
};

const trackRowDup = { ...trackRow, position: 6, recording_gid: 'rec-gid-2', recording_name: 'Money (2011 Remaster)' };

type Pool = ReturnType<ReturnType<typeof vi.fn>>;

function fakePool(opts: { albums?: unknown[]; noArtists?: boolean; noAlbums?: boolean; noTracks?: boolean } = {}): Pool {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM musicbrainz.artist') && !opts.noArtists) return { rows: [artistRow] };
      if (sql.includes('FROM musicbrainz.release_group') && !opts.noAlbums) return { rows: opts.albums ?? [albumRow] };
      if (sql.includes('FROM musicbrainz.recording') && !opts.noTracks) return { rows: [trackRow, trackRowDup] };
      return { rows: [] };
    }),
  };
}

function mockPool(pool: Pool): void {
  (getPool as ReturnType<typeof vi.fn>).mockReturnValue(pool);
}

describe('searchMusic (pool mocked)', () => {
  it('returns mapped SearchResult with bare year and deduped tracks', async () => {
    const pool = fakePool();
    mockPool(pool);

    const result = await searchMusic('pink floyd');

    expect(result.query).toBe('pink floyd');
    expect(result.source).toBe('musicbrainz');

    expect(result.artists).toHaveLength(1);
    expect(result.artists[0]).toMatchObject({
      type: 'artist',
      id: artistRow.gid,
      name: 'Pink Floyd',
      source: 'musicbrainz',
      musicbrainzId: artistRow.gid,
    });

    expect(result.albums).toHaveLength(1);
    expect(result.albums[0]).toMatchObject({
      type: 'album',
      id: albumRow.gid,
      name: 'The Dark Side of the Moon',
      artist: 'Pink Floyd',
      artistId: albumRow.artist_id,
      year: '1973',
      source: 'musicbrainz',
    });

    // trackRow + trackRowDup map to the same composed id (rg_gid-6) -> deduped to 1
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0]).toMatchObject({
      id: `${trackRow.rg_gid}-6`,
      title: 'Money',
      albumId: trackRow.rg_gid,
      albumTitle: 'The Dark Side of the Moon',
      artistName: 'Pink Floyd',
      artistId: trackRow.artist_id,
      position: 6,
      duration: '6:23',
      source: 'musicbrainz',
    });

    // parameterized: the query value is passed as a bound param, never spliced into SQL
    const allCalls = pool.query.mock.calls;
    expect(allCalls.length).toBeGreaterThan(0);
    for (const [sql, params] of allCalls) {
      expect(String(sql)).not.toContain('pink floyd');
      expect(params).toContain('%pink floyd%');
    }
  });

  it('omits year when first_release_date_year is null', async () => {
    const pool = fakePool({ albums: [albumRowNoYear] });
    mockPool(pool);
    const result = await searchMusic('dark side');
    expect(result.albums[0].year).toBeUndefined();
  });

  it('uses a tokenized AND fallback when the primary search returns nothing', async () => {
    // Primary path returns no rows for every type; the fallback must be triggered.
    let fallbackRan = false;
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('ac.name ILIKE')) {
          fallbackRan = true;
          return { rows: [albumRow] };
        }
        if (sql.includes('FROM musicbrainz.artist')) return { rows: [] };
        if (sql.includes('FROM musicbrainz.release_group')) return { rows: [] };
        if (sql.includes('FROM musicbrainz.recording')) return { rows: [] };
        return { rows: [] };
      }),
    };
    mockPool(pool);

    const result = await searchMusic('pink dark side of the moon');
    expect(fallbackRan).toBe(true);
    expect(result.albums).toHaveLength(1);
    expect(result.albums[0].name).toBe('The Dark Side of the Moon');
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining('ac.name ILIKE'),
      expect.arrayContaining(['%pink%'])
    );
  });

  it('ranks exact matches before prefix and substring in the primary artist search', async () => {
    const sqls: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        sqls.push(String(sql));
        if (sql.includes('FROM musicbrainz.artist')) return { rows: [artistRow] };
        if (sql.includes('FROM musicbrainz.release_group')) return { rows: [albumRow] };
        if (sql.includes('FROM musicbrainz.recording')) return { rows: [trackRow] };
        return { rows: [] };
      }),
    };
    mockPool(pool);

    await searchMusic('pink floyd');

    const artistSql = sqls.find((s) => s.includes('FROM musicbrainz.artist'));
    expect(artistSql).toContain('(lower(name) = lower($2)) DESC');
    expect(artistSql).toContain("(lower(name) LIKE lower($2) || '%') DESC");
    expect(artistSql).toContain('word_similarity($2, name) DESC');
    // limit moved to $3, query bound as $2
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining('FROM musicbrainz.artist'),
      expect.arrayContaining(['%pink floyd%', 'pink floyd', 5])
    );
  });

  it('ranks multi-term fallback tracks by word similarity across title and artist', async () => {
    const sqls: string[] = [];
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('ac.name ILIKE')) {
          sqls.push(String(sql));
          return { rows: [trackRow] };
        }
        if (sql.includes('FROM musicbrainz.artist')) return { rows: [] };
        if (sql.includes('FROM musicbrainz.release_group')) return { rows: [] };
        if (sql.includes('FROM musicbrainz.recording')) return { rows: [] };
        return { rows: [] };
      }),
    };
    mockPool(pool);

    const result = await searchMusic('battery metallica');
    expect(result.tracks).toHaveLength(1);

    const fallbackSql = sqls[1];
    expect(fallbackSql).toContain('word_similarity($3, rec.name)');
    expect(fallbackSql).toContain('word_similarity($3, ac.name)');
    expect(fallbackSql).toContain('word_similarity($4, rec.name)');
    expect(fallbackSql).toContain('(lower(rec.name) = lower($3))::int * 2');
    // patterns then raw terms then limit
    expect(pool.query).toHaveBeenCalledWith(
      expect.stringContaining('word_similarity'),
      expect.arrayContaining(['%battery%', '%metallica%', 'battery', 'metallica', 10])
    );
  });
});

describe('search router', () => {
  it('returns 400 for empty or whitespace-only q', async () => {
    mockPool(fakePool());
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;
    try {
      const res1 = await fetch(`${base}/api/search`);
      expect(res1.status).toBe(400);
      const res2 = await fetch(`${base}/api/search?q=%20%20`);
      expect(res2.status).toBe(400);
      expect(await res2.json()).toEqual({ error: 'Search query required' });
    } finally {
      server.close();
    }
  });

  it('returns 400 for an invalid type', async () => {
    mockPool(fakePool());
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;
    try {
      const res = await fetch(`${base}/api/search?q=floyd&type=artistzz`);
      expect(res.status).toBe(400);
    } finally {
      server.close();
    }
  });

  it('clamps limit to a maximum of 20', async () => {
    const pool = fakePool();
    mockPool(pool);
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;
    try {
      await fetch(`${base}/api/search?q=floyd&limit=999`);
      // every LIMIT bound param is <= 20
      for (const [, params] of pool.query.mock.calls) {
        const limit = Number(params[params.length - 1]);
        expect(limit).toBeLessThanOrEqual(20);
      }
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
    const base = `http://127.0.0.1:${port}`;
    try {
      const res = await fetch(`${base}/api/search?q=floyd`);
      expect(res.status).toBe(500);
    } finally {
      server.close();
    }
  });
});
