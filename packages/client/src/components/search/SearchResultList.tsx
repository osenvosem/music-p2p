import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { useSearchStore } from '@/stores/searchStore';
import { usePlayerStore } from '@/stores/playerStore';
import { playTrack as playTrackApi, PlayError } from '@/api';

export function SearchResultList() {
  const { t } = useTranslation();
  const { tracks, artists, albums } = useSearchStore();

  return (
    <div className="space-y-12">
      {/* Tracks section — at top */}
      {tracks.length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
            {t('search.section.songs')}
          </h3>
          <div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 relative z-0">
            {tracks.map((track, i) => (
              <TrackCard key={track.id} track={track} index={i} />
            ))}
          </div>
        </section>
      )}

      {/* Artists section */}
      {artists.filter((r) => r.type === 'artist').length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
            {t('search.section.artists')}
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {artists.filter((r) => r.type === 'artist').map((artist, i) => (
              <Link
                key={artist.id}
                to="/artist/$id"
                params={{ id: artist.id }}
                className="group animate-fade-in"
                style={{ animationDelay: `${i * 50}ms` }}
              >
                <div className="aspect-square overflow-hidden bg-muted rounded-lg mb-2">
                  {artist.coverArt ? (
                    <img
                      src={artist.coverArt}
                      alt={artist.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                      <svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
                    </div>
                  )}
                </div>
                <p className="text-sm font-medium leading-tight truncate">{artist.name}</p>
                <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{t('search.result.artist')}</p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Albums section */}
      {albums.length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-4">
            {t('search.section.albums')}
          </h3>
          <div className="flex gap-3 overflow-x-auto pb-2 -mx-4 px-4 relative z-0">
            {albums.map((album, i) => (
              <AlbumCard key={album.id} album={album} index={i} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function TrackCard({ track, index }: { track: { id: string; title: string; albumTitle: string; artistName: string; albumId: string; albumImageUrl?: string; position: number; duration?: string }; index: number }) {
  const { currentTrack, isPlaying, loading, playTrack: playTrackAction, togglePause } = usePlayerStore();
  const [playError, setPlayError] = useState<string | null>(null);
  const isActive = currentTrack?.id === track.id;
  const isTrackLoading = loading && isActive;

  const handlePlay = async (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setPlayError(null);
    if (isActive) {
      togglePause();
      return;
    }
    try {
      const torrentData = await playTrackApi(track.id, track.albumId, track.title, track.artistName, track.albumTitle, track.position);
      await playTrackAction(
        { id: track.id, title: track.title, position: track.position, duration: track.duration, type_: 'track' },
        track.artistName,
        track.albumTitle,
        torrentData
      );
    } catch (err) {
      if (err instanceof PlayError) {
        setPlayError(err.message);
        setTimeout(() => setPlayError(null), 5000);
      }
    }
  };

  return (
    <button
      onClick={handlePlay}
      className={`flex-shrink-0 w-40 group text-start rounded-lg overflow-hidden glass transition-all duration-200 hover:ring-1 hover:ring-foreground/20 animate-fade-in relative z-0 hover:z-10 ${isActive ? 'ring-1 ring-foreground/30' : ''}`}
      style={{ animationDelay: `${index * 50}ms` }}
    >
      <div className="aspect-square overflow-hidden bg-muted relative">
        {track.albumImageUrl ? (
          <img src={track.albumImageUrl} alt={track.albumTitle} className="w-full h-full object-cover" loading="lazy" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-muted-foreground text-2xl font-medium">
            {track.albumTitle.charAt(0)}
          </div>
        )}
        <div className={`absolute inset-0 flex items-center justify-center bg-black/40 transition-opacity ${isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}>
          {isTrackLoading ? (
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white border-t-transparent" />
          ) : isActive && isPlaying ? (
            <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="white"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>
          ) : isActive && !isPlaying ? (
            <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="white"><polygon points="6 3 20 12 6 21 6 3" /></svg>
          ) : (
            <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.5"><polygon points="6 3 20 12 6 21 6 3" /></svg>
          )}
        </div>
      </div>
      <div className="p-2.5 space-y-0.5">
        <p className="text-xs font-medium truncate">{track.title}</p>
        {playError ? (
          <p className="text-[10px] text-red-400 truncate">{playError}</p>
        ) : (
          <p className="text-[11px] text-muted-foreground truncate">{track.artistName}</p>
        )}
      </div>
    </button>
  );
}

function AlbumCard({ album, index }: { album: { id: string; name: string; artist?: string; coverArt?: string; year?: string; format?: string }; index: number }) {
  return (
    <Link
      to="/album/$id"
      params={{ id: album.id }}
      className="flex-shrink-0 w-40 group text-start rounded-lg overflow-hidden glass transition-all duration-200 hover:ring-1 hover:ring-foreground/20 animate-fade-in relative z-0 hover:z-10"
      style={{ animationDelay: `${index * 50}ms` }}
    >
      <div className="aspect-square overflow-hidden bg-muted relative">
        {album.coverArt ? (
          <img src={album.coverArt} alt={album.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" loading="lazy" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-muted-foreground text-2xl font-medium">
            {album.name.charAt(0)}
          </div>
        )}
      </div>
      <div className="p-2.5 space-y-0.5">
        <p className="text-xs font-medium truncate">{album.name}</p>
        <p className="text-[11px] text-muted-foreground truncate">
          {album.artist}
          {album.year && <span> · {album.year}</span>}
        </p>
      </div>
    </Link>
  );
}
