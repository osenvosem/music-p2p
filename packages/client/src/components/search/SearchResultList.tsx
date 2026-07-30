import { Link } from '@tanstack/react-router';
import { useSearchStore } from '@/stores/searchStore';
import type { MusicResult } from '@music-p2p/shared';

export function SearchResultList() {
  const { tracks, artists, albums } = useSearchStore();

  return (
    <div className="space-y-12">
      {tracks.length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-6">
            Tracks
          </h3>
          <div className="divide-y divide-border border-t border-b border-border">
            {tracks.map((track) => (
              <div
                key={track.id}
                className="flex items-center gap-4 py-3 px-2 -mx-2 hover:bg-secondary transition-colors cursor-pointer"
              >
                <div className="w-12 h-12 shrink-0 overflow-hidden bg-muted">
                  {track.albumImageUrl ? (
                    <img
                      src={track.albumImageUrl}
                      alt={track.albumTitle}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1"
                      >
                        <path d="M9 18V5l12-2v13" />
                        <circle cx="6" cy="18" r="3" />
                        <circle cx="18" cy="16" r="3" />
                      </svg>
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{track.title}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {track.artistName} — {track.albumTitle}
                  </p>
                </div>
                {track.duration && (
                  <span className="text-xs text-muted-foreground shrink-0">{track.duration}</span>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {artists.length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-6">
            Artists
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-px bg-border">
            {artists.map((artist: MusicResult) => (
              <Link
                key={artist.id}
                to="/artist/$id"
                params={{ id: artist.id }}
                className="group block bg-background hover:bg-secondary transition-colors"
              >
                <div className="aspect-square overflow-hidden bg-muted">
                  {artist.coverArt ? (
                    <img
                      src={artist.coverArt}
                      alt={artist.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="40"
                        height="40"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1"
                      >
                        <path d="M9 18V5l12-2v13" />
                        <circle cx="6" cy="18" r="3" />
                        <circle cx="18" cy="16" r="3" />
                      </svg>
                    </div>
                  )}
                </div>
                <div className="p-3 space-y-1">
                  <p className="text-sm font-medium leading-tight truncate">
                    {artist.name}
                  </p>
                  <p className="text-[11px] uppercase tracking-wider text-muted-foreground">
                    Artist
                  </p>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {albums.length > 0 && (
        <section>
          <h3 className="text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground mb-6">
            Albums
          </h3>
          <div className="divide-y divide-border border-t border-b border-border">
            {albums.map((album: MusicResult) => (
              <Link
                key={album.id}
                to="/album/$id"
                params={{ id: album.id }}
                className="flex items-center gap-4 py-3 px-2 -mx-2 hover:bg-secondary transition-colors"
              >
                <div className="w-12 h-12 shrink-0 overflow-hidden bg-muted">
                  {album.coverArt ? (
                    <img
                      src={album.coverArt}
                      alt={album.name}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-muted-foreground">
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="20"
                        height="20"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1"
                      >
                        <path d="M3 14.3V7.7C3 5.2 5 3 7.7 3h8.6C19 3 21 5.2 21 7.7v6.5c0 2.6-2 4.8-4.7 4.8H7.7C5 19 3 16.8 3 14.3Z" />
                        <circle cx="12" cy="12" r="3" />
                      </svg>
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium truncate">{album.name}</p>
                  {album.artist && (
                    <p className="text-xs text-muted-foreground truncate">
                      {album.artist}
                    </p>
                  )}
                </div>
                <div className="hidden sm:flex items-center gap-3 text-xs text-muted-foreground shrink-0">
                  {album.year && (
                    <span>{album.year}</span>
                  )}
                  {album.format && (
                    <span className="text-[10px] uppercase tracking-wider border border-border px-1.5 py-0.5">
                      {album.format}
                    </span>
                  )}
                  {album.label && (
                    <span className="hidden md:block truncate max-w-[120px]">
                      {album.label}
                    </span>
                  )}
                </div>
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  className="text-muted-foreground shrink-0"
                >
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
