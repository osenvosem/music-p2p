import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import { artistRoute } from '@/router';
import { getArtist } from '@/api';
import { useArtistStore } from '@/stores/artistStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { buildSections } from '@/lib/discography';
import type { Album } from '@music-p2p/shared';

export function ArtistPage() {
  const { id } = artistRoute.useParams();
  const { t } = useTranslation();
  const { artist, setArtist, setLoading, setError, isLoading } = useArtistStore();
  const visibleReleaseTypes = useSettingsStore((s) => s.visibleReleaseTypes);

  useEffect(() => {
    if (!id) return;

    setLoading(true);
    getArtist(id)
      .then((data) => {
        setArtist(data);
      })
      .catch(() => {
        setError(t('artist.loadError'));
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
        {t('artist.notFound')}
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
              {t('artist.alsoKnownAs', { names: artist.aliases.join(', ') })}
            </p>
          )}
          <p className="text-xs text-muted-foreground mt-3">
            {t('artist.releases', { count: artist.discography?.length ?? 0 })}
          </p>
        </div>
      </div>

      <h2 className="text-lg font-medium tracking-tight mb-4">{t('artist.discography')}</h2>
      <div className="space-y-8">
        {buildSections(artist.discography, visibleReleaseTypes).map((section) => (
          <div key={section.slug}>
            <h3 className="text-base font-medium tracking-tight mb-3">{t(section.label)}</h3>
            <div className="border-t border-border">
              {section.albums.map((album) => (
                <AlbumCard key={album.id} album={album} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AlbumCard({ album }: { album: Album }) {
  return (
    <div className="border-b border-border">
      <Link
        to="/album/$id"
        params={{ id: album.id }}
        className="flex items-center gap-4 py-4 px-2 hover:bg-secondary transition-colors"
      >
        <div className="size-12 shrink-0 overflow-hidden bg-muted rounded-sm">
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
      </Link>
    </div>
  );
}
