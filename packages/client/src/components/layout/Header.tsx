import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useSearchStore } from '@/stores/searchStore';
import { Music, Settings } from 'lucide-react';

export function Header() {
  const { t } = useTranslation();
  const { clearSearch } = useSearchStore();

  return (
    <header className="sticky top-0 z-50 w-full glass-strong">
      <div className="flex h-16 items-center px-6 lg:px-8">
        <Link
          to="/"
          onClick={clearSearch}
          className="flex items-center gap-2.5 text-foreground hover:opacity-80 transition-opacity"
        >
          <Music className="h-5 w-5" strokeWidth={1.5} />
          <span className="text-sm font-semibold tracking-tight">Music P2P</span>
        </Link>
        <div className="ms-auto flex items-center">
          <Link
            to="/settings"
            className="p-2 text-muted-foreground hover:text-foreground transition-colors"
            aria-label={t('nav.settings')}
          >
            <Settings className="h-5 w-5" strokeWidth={1.5} />
          </Link>
        </div>
      </div>
    </header>
  );
}
