import { Link } from '@tanstack/react-router';
import { useSearchStore } from '@/stores/searchStore';
import { Music } from 'lucide-react';

export function Header() {
  const { clearSearch } = useSearchStore();

  return (
    <header className="sticky top-0 z-50 w-full bg-background/80 backdrop-blur-md">
      <div className="flex h-16 items-center px-6 lg:px-8">
        <Link
          to="/"
          onClick={clearSearch}
          className="flex items-center gap-2.5 text-foreground hover:opacity-80 transition-opacity"
        >
          <Music className="h-5 w-5" strokeWidth={1.5} />
          <span className="text-sm font-semibold tracking-tight">Music P2P</span>
        </Link>
      </div>
    </header>
  );
}
