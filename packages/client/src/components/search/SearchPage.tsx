import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchStore } from '@/stores/searchStore';
import { SearchBar } from '@/components/search/SearchBar';
import { SearchResultList } from '@/components/search/SearchResultList';
import { showError } from '@/lib/toast';

export function SearchPage() {
  const { t } = useTranslation();
  const { query, tracks, artists, albums, isLoading, error } = useSearchStore();

  useEffect(() => {
    if (error) showError(t('error.searchFailed'));
  }, [error]);

  const showHero = !query && !isLoading && !error;
  const hasResults = tracks.length > 0 || artists.length > 0 || albums.length > 0;
  const hasNoResults = query && !isLoading && !error && !hasResults;

  if (showHero) {
    return (
      <div className="relative flex items-center justify-center px-4 overflow-hidden" style={{ height: 'calc(100vh - 3.5rem)' }}>
        <div className="flex flex-col items-center gap-5 w-full max-w-2xl">
          <div className="text-center">
            <p className="text-sm text-muted-foreground tracking-wide">
              {t('search.heroTagline')}
            </p>
          </div>
          <div className="w-full">
            <SearchBar hero />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto px-4 pt-10 pb-8">
      <div className="mb-10">
        <SearchBar hero />
      </div>

      {isLoading && !hasResults && (
        <div className="flex items-center justify-center py-24">
          <div className="flex flex-col items-center gap-3">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-foreground border-t-transparent" />
            <p className="text-xs text-muted-foreground">{t('search.searching')}</p>
          </div>
        </div>
      )}

      {hasNoResults && (
        <p className="text-sm text-muted-foreground text-center py-16">
          {t('search.noResults', { query })}
        </p>
      )}

      {hasResults && (
        <div className="pb-24">
          <SearchResultList />
        </div>
      )}
    </div>
  );
}
