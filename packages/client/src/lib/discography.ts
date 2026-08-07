import type { Album, ReleaseType } from '@music-p2p/shared';

export const SECTION_ORDER: Array<{ slug: ReleaseType; label: string }> = [
  { slug: 'album', label: 'releaseType.album' },
  { slug: 'ep', label: 'releaseType.ep' },
  { slug: 'single', label: 'releaseType.single' },
  { slug: 'live', label: 'releaseType.live' },
  { slug: 'compilation', label: 'releaseType.compilation' },
  { slug: 'soundtrack', label: 'releaseType.soundtrack' },
  { slug: 'demo', label: 'releaseType.demo' },
  { slug: 'remix', label: 'releaseType.remix' },
  { slug: 'djmix', label: 'releaseType.djmix' },
  { slug: 'mixtape', label: 'releaseType.mixtape' },
  { slug: 'spokenword', label: 'releaseType.spokenword' },
  { slug: 'interview', label: 'releaseType.interview' },
  { slug: 'audiobook', label: 'releaseType.audiobook' },
  { slug: 'broadcast', label: 'releaseType.broadcast' },
  { slug: 'other', label: 'releaseType.other' },
];

export const TOGGLEABLE_SECTIONS = SECTION_ORDER.filter((s) => s.slug !== 'album');

export function groupByType(albums: Album[] | undefined): Record<ReleaseType, Album[]> {
  const groups = {} as Record<ReleaseType, Album[]>;
  for (const album of albums ?? []) {
    const slug = album.type ?? 'other';
    (groups[slug] ??= []).push(album);
  }
  return groups;
}

export function buildSections(
  albums: Album[] | undefined,
  visibleReleaseTypes: ReleaseType[]
): Array<{ slug: ReleaseType; label: string; albums: Album[] }> {
  const groups = groupByType(albums);
  const known = new Set(SECTION_ORDER.map((s) => s.slug));
  const ordered = SECTION_ORDER.map(({ slug, label }) => ({
    slug,
    label,
    albums: groups[slug] ?? [],
  })).filter((s) => s.slug === 'album' || visibleReleaseTypes.includes(s.slug));
  const leftover = Object.entries(groups)
    .filter(([slug]) => !known.has(slug as ReleaseType))
    .map(([slug, items]) => ({ slug: slug as ReleaseType, label: 'releaseType.other', albums: items }));
  return [...ordered, ...leftover].filter((s) => s.albums.length > 0);
}
