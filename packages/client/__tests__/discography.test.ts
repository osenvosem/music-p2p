import { describe, it, expect } from 'vitest';
import { buildSections, TOGGLEABLE_SECTIONS } from '../src/lib/discography';
import type { Album, ReleaseType } from '@music-p2p/shared';

function makeAlbum(id: string, type: ReleaseType): Album {
  return {
    id,
    title: `Album ${id}`,
    source: 'musicbrainz',
    artist: 'Metallica',
    artistId: 'a1',
    tracklist: [],
    type,
  };
}

const albums: Album[] = [
  makeAlbum('1', 'album'),
  makeAlbum('2', 'ep'),
  makeAlbum('3', 'single'),
  makeAlbum('4', 'live'),
];

describe('TOGGLEABLE_SECTIONS', () => {
  it('excludes album and keeps the other 14 slugs', () => {
    const slugs = TOGGLEABLE_SECTIONS.map((s) => s.slug);
    expect(slugs).not.toContain('album');
    expect(slugs).toHaveLength(14);
    expect(slugs).toContain('ep');
    expect(slugs).toContain('single');
    expect(slugs).toContain('live');
  });
});

describe('buildSections', () => {
  it('shows only the album section when nothing is visible', () => {
    const sections = buildSections(albums, []);
    expect(sections.map((s) => s.slug)).toEqual(['album']);
    expect(sections[0].albums).toHaveLength(1);
  });

  it('shows a section when its type is in visibleReleaseTypes', () => {
    const sections = buildSections(albums, ['ep', 'live']);
    expect(sections.map((s) => s.slug)).toEqual(['album', 'ep', 'live']);
    expect(sections.find((s) => s.slug === 'ep')!.albums).toHaveLength(1);
  });

  it('keeps fixed order Albums → EPs → Singles → Live regardless of input order', () => {
    const sections = buildSections(albums, ['live', 'single', 'ep']);
    expect(sections.map((s) => s.slug)).toEqual(['album', 'ep', 'single', 'live']);
  });

  it('buckets unknown slugs into an other-labeled trailing section', () => {
    const withUnknown = [...albums, { ...makeAlbum('5', 'bogus' as ReleaseType) }];
    const sections = buildSections(withUnknown, []);
    const last = sections[sections.length - 1];
    expect(last.label).toBe('releaseType.other');
    expect(last.albums).toHaveLength(1);
  });

  it('buckets albums with no type into the other section when other is enabled', () => {
    const untagged = { ...makeAlbum('6', 'album' as ReleaseType), type: undefined };
    const sections = buildSections([untagged], ['other']);
    expect(sections.map((s) => s.slug)).toEqual(['other']);
    expect(sections[0].label).toBe('releaseType.other');
    expect(sections[0].albums).toHaveLength(1);
  });

  it('returns an empty array when albums is undefined', () => {
    expect(buildSections(undefined, [])).toEqual([]);
  });
});
