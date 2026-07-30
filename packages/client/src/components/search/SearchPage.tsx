import { useSearchStore } from '@/stores/searchStore';
import { SearchBar } from '@/components/search/SearchBar';
import { SearchResultList } from '@/components/search/SearchResultList';

export function SearchPage() {
  const { query, tracks, artists, albums, isLoading, isCacheOnly, error } = useSearchStore();

  const showHero = !query && !isLoading && !error;
  const hasResults = tracks.length > 0 || artists.length > 0 || albums.length > 0;
  const hasNoResults = query && !isLoading && !error && !hasResults;
  const showResults = query && !isLoading && !error && hasResults;

  if (showHero) {
    return (
      <div className="relative flex items-center justify-center px-4" style={{ height: 'calc(100vh - 4rem)' }}>
        <div className="flex flex-col items-center gap-6 w-full max-w-2xl">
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

      {isLoading && (
        <div className="flex items-center justify-center py-24">
          <div className="flex flex-col items-center gap-3">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-foreground border-t-transparent" />
            <p className="text-xs text-muted-foreground">Searching...</p>
          </div>
        </div>
      )}

      {isCacheOnly && hasResults && (
        <div className="flex items-center justify-center py-2">
          <p className="text-xs text-muted-foreground flex items-center gap-2">
            <div className="h-3 w-3 animate-spin rounded-full border border-muted-foreground border-t-transparent" />
            Showing cached results — still searching...
          </p>
        </div>
      )}

      {error && (
        <div className="flex items-center justify-center py-16">
          <div className="text-sm text-destructive border border-destructive/30 px-4 py-3">
            {error}
          </div>
        </div>
      )}

      {hasNoResults && (
        <p className="text-sm text-muted-foreground text-center py-16">
          No results found for &ldquo;{query}&rdquo;. Try a different search term.
        </p>
      )}

      {showResults && (
        <div className="pb-24">
          <SearchResultList />
        </div>
      )}
    </div>
  );
}
