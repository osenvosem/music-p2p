import type { Album, ReleaseType } from '@music-p2p/shared';

export const SECTION_ORDER: Array<{ slug: ReleaseType; label: string }> = [
  { slug: 'album', label: 'Studio albums' },
  { slug: 'ep', label: 'EPs' },
  { slug: 'single', label: 'Singles' },
  { slug: 'live', label: 'Live albums' },
  { slug: 'compilation', label: 'Compilations' },
  { slug: 'soundtrack', label: 'Soundtracks' },
  { slug: 'demo', label: 'Demos' },
  { slug: 'remix', label: 'Remixes' },
  { slug: 'djmix', label: 'DJ mixes' },
  { slug: 'mixtape', label: 'Mixtapes' },
  { slug: 'spokenword', label: 'Spoken word' },
  { slug: 'interview', label: 'Interviews' },
  { slug: 'audiobook', label: 'Audiobooks' },
  { slug: 'broadcast', label: 'Broadcasts' },
  { slug: 'other', label: 'Other' },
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
    .map(([slug, items]) => ({ slug: slug as ReleaseType, label: 'Other', albums: items }));
  return [...ordered, ...leftover].filter((s) => s.albums.length > 0);
}
