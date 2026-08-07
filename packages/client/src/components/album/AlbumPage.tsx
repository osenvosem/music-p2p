import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { albumRoute } from '@/router';
import { usePlayerStore } from '@/stores/playerStore';
import { playTrack as playTrackApi, preloadAlbum, PlayError } from '@/api';
import { LiveBadge } from '@/components/ui/LiveBadge';
import { showError } from '@/lib/toast';
import type { Album as AlbumType, Track } from '@music-p2p/shared';

const ALBUM_NOT_FOUND = 'album.notFound';

export function AlbumPage() {
  const { id } = albumRoute.useParams();
  const warmupTorrent = usePlayerStore((s) => s.warmupTorrent);
  const { t } = useTranslation();
  const [album, setAlbum] = useState<AlbumType | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/artists/${id}/albums/${id}`, { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(ALBUM_NOT_FOUND);
        return res.json();
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        setAlbum(data);
        setError(null);
        setLoading(false);
        // Start preloading torrent in background
        preloadAlbum(data.artist, data.title)
          .then((pre) => { if (pre && pre.torrentHash && !controller.signal.aborted) warmupTorrent(pre); })
          .catch(() => {});
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : ALBUM_NOT_FOUND);
        setLoading(false);
      });

    return () => controller.abort();
  }, [id]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-accent-green border-t-transparent" />
      </div>
    );
  }

  if (error || !album) {
    return (
      <div className="container mx-auto px-4 py-16 text-center text-muted-foreground">
        {error && error !== ALBUM_NOT_FOUND ? error : t('album.notFound')}
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="flex flex-col md:flex-row gap-8 mb-10">
        <div className="relative w-48 h-48 shrink-0 overflow-hidden glass rounded-xl">
          {album.imageUrl ? (
            <img
              src={album.imageUrl}
              alt={album.title}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-muted-foreground text-4xl font-medium">
              {album.title.charAt(0)}
            </div>
          )}
          {/\s[Ll]ive\b|\bLive\b|\(Live\)/.test(album.title) && <LiveBadge />}
        </div>
        <div className="flex flex-col justify-center">
          <h1 className="text-3xl font-medium tracking-tight mb-1">{album.title}</h1>
          {album.artist && (
            <Link
              to="/artist/$id"
              params={{ id: album.artistId }}
              className="text-sm text-muted-foreground hover:underline mb-1"
            >
              {album.artist}
            </Link>
          )}
          <div className="flex items-center gap-3 text-xs text-muted-foreground mt-1">
            {album.year && <span>{album.year}</span>}
            {album.format && (
              <span className="uppercase tracking-wider border border-border px-1.5 py-0.5">
                {album.format}
              </span>
            )}
            {album.label && <span>{album.label}</span>}
          </div>
        </div>
      </div>

      <h2 className="text-lg font-medium tracking-tight mb-4">{t('album.tracklist')}</h2>
      <div className="border-t border-border">
        {album.tracklist.map((track) => (
          <TrackRow
            key={track.id}
            track={track}
            album={album}
            artistName={album.artist}
          />
        ))}
        {album.tracklist.length === 0 && (
          <p className="text-sm text-muted-foreground text-center py-8">
            {t('album.noTracks')}
          </p>
        )}
      </div>
    </div>
  );
}

function TrackRow({
  track,
  album,
  artistName,
}: {
  track: Track;
  album: AlbumType;
  artistName: string;
}) {
  const { currentTrack, isPlaying, loading, playTrack: playTrackAction, togglePause, warmupTorrent } = usePlayerStore();
  const [starting, setStarting] = useState(false);

  const isActive = currentTrack?.id === track.id;
  const isTrackLoading = loading && isActive;
  const isStarting = starting && !isActive;

  const handlePlay = async () => {
    if (isActive) {
      togglePause();
      return;
    }

    setStarting(true);
    // Warm the torrent cache first (searches + caches + starts preloading) so
    // the play lookup below hits instantly instead of racing its own search.
    const pre = await preloadAlbum(artistName, album.title, track.title, track.position).catch(() => null);
    if (pre && pre.torrentHash) warmupTorrent(pre);

    try {
      const torrentData = await playTrackApi(
        track.id,
        album.id,
        track.title,
        artistName,
        album.title,
        track.position
      );
      await playTrackAction(track, artistName, album.title, torrentData, album.tracklist, album.imageUrl || undefined);
    } catch (err) {
      if (err instanceof PlayError) {
        showError(err.message);
      }
    } finally {
      setStarting(false);
    }
  };

  return (
    <div
      className={`flex items-center gap-3 px-4 py-2.5 hover:bg-secondary/50 transition-colors border-b border-border rounded ${isActive ? 'glass' : ''}`}
    >
      <span className="w-6 text-center text-xs text-muted-foreground">
        {track.position}
      </span>
      <button
        onClick={handlePlay}
        disabled={isTrackLoading || isStarting}
        className="flex-1 flex items-center gap-2 text-start min-w-0"
      >
        {isTrackLoading || isStarting ? (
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
      {track.duration ? (
        <span className="text-xs text-muted-foreground">{track.duration}</span>
      ) : null}
    </div>
  );
}
