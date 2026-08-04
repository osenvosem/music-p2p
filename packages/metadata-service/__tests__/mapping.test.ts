import { describe, it, expect } from 'vitest';
import { formatDuration, mapArtistRow, mapAlbumRow, mapTrackRow } from '../src/mapping.js';

describe('formatDuration', () => {
  it('formats ms as m:ss', () => {
    expect(formatDuration(273000)).toBe('4:33');
    expect(formatDuration(59000)).toBe('0:59');
    expect(formatDuration(60000)).toBe('1:00');
    expect(formatDuration(3600000)).toBe('60:00');
  });
  it('returns undefined for null', () => {
    expect(formatDuration(null)).toBeUndefined();
  });
});

describe('mapArtistRow', () => {
  it('maps a pg artist row to MusicResult', () => {
    const row = {
      id: 1, gid: '83d91898-7763-47d7-b03b-b92132375c47',
      name: 'Pink Floyd', sort_name: 'Pink Floyd',
      begin_date_year: 1965, comment: 'English rock band',
    };
    const r = mapArtistRow(row);
    expect(r.id).toBe(row.gid);
    expect(r.name).toBe('Pink Floyd');
    expect(r.coverArt).toBeUndefined();
    expect(r.source).toBe('musicbrainz');
  });
});

describe('mapAlbumRow', () => {
  it('maps a pg release_group row to MusicResult with year', () => {
    const row = {
      id: 1, gid: 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f',
      name: 'The Dark Side of the Moon', artist_name: 'Pink Floyd', artist_id: '83d91898-7763-47d7-b03b-b92132375c47',
      first_release_date_year: 1973, first_release_date_month: 3, first_release_date_day: 1,
    };
    const r = mapAlbumRow(row);
    expect(r.id).toBe(row.gid);
    expect(r.name).toBe('The Dark Side of the Moon');
    expect(r.artist).toBe('Pink Floyd');
    expect(r.artistId).toBe(row.artist_id);
    expect(r.year).toBe('1973');
    expect(r.source).toBe('musicbrainz');
  });
});

describe('mapTrackRow', () => {
  it('maps a pg track row to TrackSearchResult with composed id', () => {
    const row = {
      recording_gid: 'rec-gid', recording_name: 'Money',
      position: 6, track_length: 383000,
      rg_gid: 'b26e2d4b-6c0c-3a20-9a4f-1f1b2e5f5f5f',
      rg_name: 'The Dark Side of the Moon',
      artist_name: 'Pink Floyd', artist_id: '83d91898-7763-47d7-b03b-b92132375c47',
    };
    const r = mapTrackRow(row);
    expect(r.id).toBe(`${row.rg_gid}-6`);
    expect(r.title).toBe('Money');
    expect(r.albumId).toBe(row.rg_gid);
    expect(r.albumTitle).toBe('The Dark Side of the Moon');
    expect(r.artistName).toBe('Pink Floyd');
    expect(r.artistId).toBe(row.artist_id);
    expect(r.position).toBe(6);
    expect(r.duration).toBe('6:23');
    expect(r.source).toBe('musicbrainz');
  });
});
