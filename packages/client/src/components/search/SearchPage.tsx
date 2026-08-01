import { useEffect } from 'react';
import { useSearchStore } from '@/stores/searchStore';
import { SearchBar } from '@/components/search/SearchBar';
import { SearchResultList } from '@/components/search/SearchResultList';
import { showError } from '@/lib/toast';

export function SearchPage() {
  const { query, tracks, artists, albums, isLoading, isCacheOnly, error } = useSearchStore();

  useEffect(() => {
    if (error) showError(error);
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
              Search and stream music from the torrent network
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
            <p className="text-xs text-muted-foreground">Searching...</p>
          </div>
        </div>
      )}

      {hasNoResults && (
        <p className="text-sm text-muted-foreground text-center py-16">
          No results found for &ldquo;{query}&rdquo;. Try a different search term.
        </p>
      )}

      {hasResults && (
        <div className="pb-24">
          <SearchResultList />
          {isCacheOnly && (
            <div className="flex items-center justify-center gap-2 mt-6 animate-pulse-glow">
              <div className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
              <p className="text-xs text-muted-foreground">Still searching...</p>
              <div className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
