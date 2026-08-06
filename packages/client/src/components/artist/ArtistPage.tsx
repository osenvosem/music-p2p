import { useEffect, useState } from 'react';
import { Link } from '@tanstack/react-router';
import { artistRoute } from '@/router';
import { getArtist } from '@/api';
import { useArtistStore } from '@/stores/artistStore';
import type { Album, Track, ReleaseType } from '@music-p2p/shared';
import { playTrack as playTrackApi, PlayError } from '@/api';
import { usePlayerStore } from '@/stores/playerStore';
import { showError } from '@/lib/toast';

const SECTION_ORDER: Array<{ slug: ReleaseType; label: string }> = [
  { slug: 'album', label: 'Albums' },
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

function groupByType(albums: Album[] | undefined): Record<ReleaseType, Album[]> {
  const groups = {} as Record<ReleaseType, Album[]>;
  for (const album of albums ?? []) {
    const slug = album.type ?? 'other';
    (groups[slug] ??= []).push(album);
  }
  return groups;
}

function buildSections(albums: Album[] | undefined): Array<{ slug: ReleaseType; label: string; albums: Album[] }> {
  const groups = groupByType(albums);
  const known = new Set(SECTION_ORDER.map((s) => s.slug));
  const ordered = SECTION_ORDER.map(({ slug, label }) => ({
    slug,
    label,
    albums: groups[slug] ?? [],
  }));
  const leftover = Object.entries(groups)
    .filter(([slug]) => !known.has(slug as ReleaseType))
    .map(([slug, items]) => ({ slug: slug as ReleaseType, label: 'Other', albums: items }));
  return [...ordered, ...leftover].filter((s) => s.albums.length > 0);
}

export function ArtistPage() {
  const { id } = artistRoute.useParams();
  const { artist, setArtist, setLoading, setError, isLoading } = useArtistStore();
  const [expandedAlbum, setExpandedAlbum] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;

    setLoading(true);
    getArtist(id)
      .then((data) => {
        setArtist(data);
      })
      .catch(() => {
        setError('Failed to load artist');
      });
  }, [id, setArtist, setLoading, setError]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-accent-green border-t-transparent" />
      </div>
    );
  }

  if (!artist) {
    return (
      <div className="container mx-auto px-4 py-16 text-center text-muted-foreground">
        Artist not found
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex flex-col md:flex-row gap-6 mb-10">
        <div className="w-32 h-32 shrink-0 overflow-hidden bg-muted rounded-lg">
          {artist.imageUrl ? (
            <img
              src={artist.imageUrl}
              alt={artist.name}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground text-2xl font-medium">
              {artist.name.charAt(0)}
            </div>
          )}
        </div>
        <div>
          <h1 className="text-3xl font-medium tracking-tight mb-1">{artist.name}</h1>
          {artist.realName && (
            <p className="text-sm text-muted-foreground mb-1">{artist.realName}</p>
          )}
          {artist.aliases && artist.aliases.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Also known as: {artist.aliases.join(', ')}
            </p>
          )}
          <p className="text-xs text-muted-foreground mt-3">
            {artist.discography?.length ?? 0} releases
          </p>
        </div>
      </div>

      <h2 className="text-lg font-medium tracking-tight mb-4">Discography</h2>
      <div className="space-y-8">
        {buildSections(artist.discography).map((section) => (
          <div key={section.slug}>
            <h3 className="text-base font-medium tracking-tight mb-3">{section.label}</h3>
            <div className="border-t border-border">
              {section.albums.map((album) => (
                <AlbumCard
                  key={album.id}
                  album={album}
                  artistName={artist.name}
                  isExpanded={expandedAlbum === album.id}
                  onToggle={() =>
                    setExpandedAlbum(expandedAlbum === album.id ? null : album.id)
                  }
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AlbumCard({
  album,
  artistName,
  isExpanded,
  onToggle,
}: {
  album: Album;
  artistName: string;
  isExpanded: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="border-b border-border">
      <Link
        to="/album/$id"
        params={{ id: album.id }}
        className="flex items-center gap-4 py-4 hover:bg-secondary transition-colors"
      >
        <div className="w-12 h-12 shrink-0 overflow-hidden bg-muted rounded">
          {album.imageUrl ? (
            <img
              src={album.imageUrl}
              alt={album.title}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground text-sm">
              {album.title.charAt(0)}
            </div>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium truncate">{album.title}</p>
          <p className="text-xs text-muted-foreground">
            {album.year}
            {album.format && ` \u00B7 ${album.format}`}
          </p>
        </div>
        <button
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggle();
          }}
          className="p-1 shrink-0"
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`}
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      </Link>

      {isExpanded && (
        <div className="border-t border-border">
          {album.tracklist.map((track) => (
            <TrackRow
              key={track.id}
              track={track}
              album={album}
              artistName={artistName}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TrackRow({
  track,
  album,
  artistName,
}: {
  track: Track;
  album: Album;
  artistName: string;
}) {
  const { currentTrack, isPlaying, loading, playTrack: playTrackAction, togglePause } = usePlayerStore();

  const isActive = currentTrack?.id === track.id;
  const isTrackLoading = loading && isActive;

  const handlePlay = async () => {
    if (isActive) {
      togglePause();
      return;
    }

    try {
      const torrentData = await playTrackApi(
        track.id,
        album.id,
        track.title,
        artistName,
        album.title
      );
      await playTrackAction(track, artistName, album.title, torrentData, album.tracklist, album.imageUrl || undefined);
    } catch (err) {
      if (err instanceof PlayError) {
        showError(err.message);
      }
    }
  };

  return (
    <div
      className={`flex items-center gap-3 px-4 py-2.5 hover:opacity-70 transition-opacity ${isActive ? 'bg-muted' : ''}`}
    >
      <span className="w-6 text-center text-xs text-muted-foreground">
        {track.position}
      </span>
      <button
        onClick={handlePlay}
        disabled={isTrackLoading}
        className="flex-1 flex items-center gap-2 text-left min-w-0"
      >
        {isTrackLoading ? (
          <div className="h-4 w-4 animate-spin rounded-full border-2 border-accent-green border-t-transparent shrink-0" />
        ) : isActive && isPlaying ? (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="text-accent-green shrink-0"
          >
            <rect x="6" y="4" width="4" height="16" rx="1" />
            <rect x="14" y="4" width="4" height="16" rx="1" />
          </svg>
        ) : isActive && !isPlaying ? (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="currentColor"
            className="text-accent-green shrink-0"
          >
            <polygon points="6 3 20 12 6 21 6 3" />
          </svg>
        ) : (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="text-muted-foreground shrink-0"
          >
            <polygon points="6 3 20 12 6 21 6 3" />
          </svg>
        )}
        <span className={`text-sm truncate ${isActive ? 'text-accent-green' : ''}`}>
          {track.title}
        </span>
      </button>
      {track.duration && (
        <span className="text-xs text-muted-foreground">{track.duration}</span>
      )}
    </div>
  );
}
