import { useState, useCallback, useRef, useEffect } from 'react';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { searchMusic } from '@/api';
import { useSearchStore } from '@/stores/searchStore';

interface SearchBarProps {
  hero?: boolean;
}

export function SearchBar({ hero }: SearchBarProps) {
  const [value, setValue] = useState('');
  const { query, setQuery, setLoading, setSearchResults, setError } = useSearchStore();
  const inputRef = useRef<HTMLInputElement>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setValue(query);
    inputRef.current?.focus();
  }, [query]);

  useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  const performSearch = useCallback(async (searchQuery: string) => {
    if (!searchQuery.trim()) return;

    setLoading(true);
    setQuery(searchQuery);

    try {
      const results = await searchMusic(searchQuery);
      setSearchResults(results);
    } catch {
      setError('Search failed. Please try again.');
    }
  }, [setQuery, setLoading, setSearchResults, setError]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setValue(val);

    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => {
      performSearch(val);
    }, 400);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      performSearch(value);
    }
  };

  const handleClear = () => {
    setValue('');
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    setQuery('');
    setSearchResults({ query: '', tracks: [], artists: [], albums: [], source: '' });
    inputRef.current?.focus();
  };

  return (
    <div className={cn('relative', hero && 'w-full mx-auto')}>
      <div className="relative">
        {hero && (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="absolute left-5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
        )}
        {!hero && (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="M21 21l-4.3-4.3" />
          </svg>
        )}
        <Input
          ref={inputRef}
          id={hero ? 'hero-search-input' : 'search-input'}
          type="search"
          placeholder={hero ? 'Search artists, albums, songs...' : 'Search...'}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          className={cn(
            'w-full text-foreground placeholder:text-muted-foreground transition-all',
            hero && 'h-16 pl-14 pr-14 text-lg border-2 bg-secondary/50 border-border hover:border-muted-foreground/30 focus-visible:ring-2 focus-visible:ring-ring/30 rounded-xl shadow-sm',
            !hero && 'h-9 pl-9 pr-8 text-sm bg-background border-input'
          )}
        />
        {value && (
          <button
            onClick={handleClear}
            className={cn(
              'absolute top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors',
              hero ? 'right-5' : 'right-2'
            )}
          >
            {hero ? (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M18 6L6 18" />
                <path d="M6 6l12 12" />
              </svg>
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M18 6L6 18" />
                <path d="M6 6l12 12" />
              </svg>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
