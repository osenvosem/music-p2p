import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getPool, resetPool } from '../src/db.js';
import { searchMusic } from '../src/search.js';
import { getArtist } from '../src/artist.js';
import { getAlbum } from '../src/album.js';
import { resolveReleaseGroupCover, resolveReleaseCover } from '../src/coverArt.js';
import { applyPacket, getTableColumns } from '../src/replication/apply.js';
import { parsePendingData, parsePendingKeys } from '../src/replication/packet.js';

if (process.env.TEST_DATABASE_URL && !process.env.DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}

const URL = process.env.TEST_DATABASE_URL;
const describeOrSkip = URL ? describe : describe.skip;

describeOrSkip('integration (Postgres)', () => {
  let pool: ReturnType<typeof getPool>;

  beforeAll(async () => {
    await resetPool();
    pool = getPool();

    await pool.query('CREATE SCHEMA IF NOT EXISTS musicbrainz');
    await pool.query('CREATE SCHEMA IF NOT EXISTS cover_art_archive');
    await pool.query('CREATE EXTENSION IF NOT EXISTS pg_trgm');

    await pool.query('DROP TABLE IF EXISTS cover_art_archive.release_group_cover_art');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.artist_alias');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.track');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.medium');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.release_first_release_date');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.recording_first_release_date');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.release');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.recording');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.release_group');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.artist_credit_name');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.artist_credit');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.artist');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.release_status');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.medium_format');
    await pool.query('DROP TABLE IF EXISTS musicbrainz.replication_control');
    await pool.query('DROP TABLE IF EXISTS cover_art_archive.cover_art_type');
    await pool.query('DROP TABLE IF EXISTS cover_art_archive.cover_art');

    await pool.query('CREATE TABLE musicbrainz.replication_control (id integer PRIMARY KEY, current_schema_sequence integer NOT NULL DEFAULT 0, current_replication_sequence integer NOT NULL DEFAULT 0, last_replication_date timestamp)');
    await pool.query('CREATE TABLE musicbrainz.artist (id integer PRIMARY KEY, gid uuid UNIQUE, name text, sort_name text, begin_date_year smallint, comment text)');
    await pool.query('CREATE TABLE musicbrainz.artist_credit (id integer PRIMARY KEY, name text)');
    await pool.query('CREATE TABLE musicbrainz.artist_credit_name (id integer PRIMARY KEY, artist_credit integer REFERENCES musicbrainz.artist_credit(id), position smallint, artist integer REFERENCES musicbrainz.artist(id))');
    await pool.query('CREATE TABLE musicbrainz.release_group (id integer PRIMARY KEY, gid uuid UNIQUE, name text, artist_credit integer REFERENCES musicbrainz.artist_credit(id))');
    await pool.query('CREATE TABLE musicbrainz.release (id integer PRIMARY KEY, gid uuid UNIQUE, name text, release_group integer REFERENCES musicbrainz.release_group(id), artist_credit integer REFERENCES musicbrainz.artist_credit(id), status smallint)');
    await pool.query('CREATE TABLE musicbrainz.release_first_release_date (release integer PRIMARY KEY REFERENCES musicbrainz.release(id), year smallint, month smallint, day smallint)');
    await pool.query('CREATE TABLE musicbrainz.release_status (id smallint PRIMARY KEY, name text)');
    await pool.query('CREATE TABLE musicbrainz.medium (id integer PRIMARY KEY, release integer REFERENCES musicbrainz.release(id), format smallint, position smallint)');
    await pool.query('CREATE TABLE musicbrainz.medium_format (id smallint PRIMARY KEY, name text)');
    await pool.query('CREATE TABLE musicbrainz.track (id integer PRIMARY KEY, recording integer, medium integer REFERENCES musicbrainz.medium(id), position smallint, length integer)');
    await pool.query('CREATE TABLE musicbrainz.recording (id integer PRIMARY KEY, gid uuid UNIQUE, name text)');
    await pool.query('CREATE TABLE musicbrainz.artist_alias (id integer PRIMARY KEY, artist integer, name text, sort_name text)');
    await pool.query('CREATE TABLE cover_art_archive.release_group_cover_art (id integer PRIMARY KEY, release_group integer, release integer)');
    await pool.query('CREATE TABLE cover_art_archive.cover_art (id integer PRIMARY KEY, release integer, mime_type text, ordering integer)');
    await pool.query('CREATE TABLE cover_art_archive.cover_art_type (id integer PRIMARY KEY, type_id integer)');

    await pool.query("INSERT INTO musicbrainz.artist (id, gid, name, sort_name, begin_date_year) VALUES (1, '83d91898-7763-47d7-b03b-b92132375c47', 'Pink Floyd', 'Pink Floyd', 1965)");
    await pool.query("INSERT INTO musicbrainz.artist_credit (id, name) VALUES (1, 'Pink Floyd')");
    await pool.query("INSERT INTO musicbrainz.artist_credit_name (id, artist_credit, position, artist) VALUES (1, 1, 0, 1)");
    await pool.query("INSERT INTO musicbrainz.release_group (id, gid, name, artist_credit) VALUES (1, 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f', 'The Dark Side of the Moon', 1)");
    await pool.query("INSERT INTO musicbrainz.release_status (id, name) VALUES (1, 'Official')");
    await pool.query("INSERT INTO musicbrainz.release (id, gid, name, release_group, artist_credit, status) VALUES (1, 'f27ec8db-af05-4f36-916e-3d57f91ecf5e', 'The Dark Side of the Moon', 1, 1, 1)");
    await pool.query("INSERT INTO musicbrainz.release_first_release_date (release, year, month, day) VALUES (1, 1973, 3, 1)");
    await pool.query("INSERT INTO musicbrainz.medium_format (id, name) VALUES (1, 'CD')");
    await pool.query("INSERT INTO musicbrainz.medium (id, release, format, position) VALUES (1, 1, 1, 1)");
    await pool.query("INSERT INTO musicbrainz.recording (id, gid, name) VALUES (1, '11111111-2222-3333-4444-555555555555', 'Money')");
    await pool.query("INSERT INTO musicbrainz.track (id, recording, medium, position, length) VALUES (1, 1, 1, 6, 383000)");
    await pool.query("INSERT INTO musicbrainz.artist_alias (id, artist, name, sort_name) VALUES (1, 1, 'The Floyd', 'Floyd')");
    await pool.query("INSERT INTO cover_art_archive.cover_art (id, release, mime_type, ordering) VALUES (1, 1, 'image/jpeg', 0)");
    await pool.query("INSERT INTO cover_art_archive.cover_art_type (id, type_id) VALUES (1, 1)");
    await pool.query("INSERT INTO cover_art_archive.release_group_cover_art (id, release_group, release) VALUES (1, 1, 1)");
    await pool.query("INSERT INTO musicbrainz.replication_control (id, current_schema_sequence, current_replication_sequence) VALUES (1, 0, 0) ON CONFLICT (id) DO NOTHING");
  });

  afterAll(async () => {
    await pool.end();
  });

  it('searches artists by name', async () => {
    const r = await searchMusic('pink floyd');
    expect(r.artists.some((a) => a.name === 'Pink Floyd')).toBe(true);
  });

  it('searches albums by name', async () => {
    const r = await searchMusic('dark side');
    expect(r.albums.some((a) => a.name.includes('Dark Side'))).toBe(true);
  });

  it('searches tracks by name', async () => {
    const r = await searchMusic('money');
    expect(r.tracks.some((t) => t.title === 'Money' && t.duration === '6:23')).toBe(true);
  });

  it('returns artist with aliases, discography, and cover art', async () => {
    const artist = await getArtist('83d91898-7763-47d7-b03b-b92132375c47');
    expect(artist).not.toBeNull();
    expect(artist!.aliases).toContain('The Floyd');
    expect(artist!.discography).toHaveLength(1);
    expect(artist!.discography![0].title).toBe('The Dark Side of the Moon');
    expect(artist!.discography![0].year).toBe('1973');
    expect(artist!.imageUrl).toBe('/cover-art/release/f27ec8db-af05-4f36-916e-3d57f91ecf5e/250');
  });

  it('returns album with tracklist, format, and bare year', async () => {
    const album = await getAlbum('b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f');
    expect(album).not.toBeNull();
    expect(album!.artist).toBe('Pink Floyd');
    expect(album!.format).toBe('CD');
    expect(album!.year).toBe('1973');
    expect(album!.tracklist).toHaveLength(1);
    expect(album!.tracklist[0].id).toBe('b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f-1');
    expect(album!.tracklist[0].title).toBe('Money');
    expect(album!.tracklist[0].duration).toBe('6:23');
  });

  it('resolves cover art via release-group path', async () => {
    const cover = await resolveReleaseGroupCover('b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f');
    expect(cover).not.toBeNull();
    expect(cover!.releaseGid).toBe('f27ec8db-af05-4f36-916e-3d57f91ecf5e');
    expect(cover!.coverId).toBe(1);
  });

  it('resolves cover art via release path', async () => {
    const cover = await resolveReleaseCover('f27ec8db-af05-4f36-916e-3d57f91ecf5e');
    expect(cover).not.toBeNull();
    expect(cover!.coverId).toBe(1);
    expect(cover!.mimeType).toBe('image/jpeg');
  });

  it('returns null for non-existent release-group cover', async () => {
    const cover = await resolveReleaseGroupCover('00000000-0000-0000-0000-000000000000');
    expect(cover).toBeNull();
  });

  it('returns null for non-existent release cover', async () => {
    const cover = await resolveReleaseCover('00000000-0000-0000-0000-000000000000');
    expect(cover).toBeNull();
  });

  it('returns null for non-existent artist', async () => {
    const artist = await getArtist('00000000-0000-0000-0000-000000000000');
    expect(artist).toBeNull();
  });

  it('returns null for non-existent album', async () => {
    const album = await getAlbum('00000000-0000-0000-0000-000000000000');
    expect(album).toBeNull();
  });

  it('applies a synthetic replication packet end-to-end', async () => {
    const client = await pool.connect();
    try {
      const columns = await getTableColumns(client);
      const text = [
        `1\t1\tartist\ti\t\\N\t{"id":2,"gid":"aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee","name":"New Band","sort_name":"New Band","begin_date_year":2000,"comment":""}`,
      ].join('\n');
      const rowsData = parsePendingData(text);
      const keys = parsePendingKeys('1\tartist\t["id"]\n');
      await applyPacket(client as any, rowsData, keys, columns);

      const { rows: check } = await client.query(`SELECT name FROM musicbrainz.artist WHERE id = 2`);
      expect(check).toHaveLength(1);
      expect(check[0].name).toBe('New Band');
    } finally {
      client.release();
    }
  });
});
