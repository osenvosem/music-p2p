import { Link, useNavigate, useRouter } from '@tanstack/react-router';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchStore } from '@/stores/searchStore';
import { useAuthStore } from '@/stores/authStore';
import { ChevronLeft, ChevronRight, History, Music, Settings, LogOut } from 'lucide-react';

function useHistoryNav() {
  const router = useRouter();
  const history = router.history;

  const readNav = useCallback(() => {
    const index = history.location.state.__TSR_index ?? 0;
    return {
      canBack: index > 0,
      canForward: index < history.length - 1,
    };
  }, [history]);

  const [nav, setNav] = useState(readNav);

  useEffect(() => history.subscribe(() => setNav(readNav())), [history, readNav]);

  return {
    ...nav,
    back: () => history.back(),
    forward: () => history.forward(),
  };
}

export function Header() {
  const { t } = useTranslation();
  const { clearSearch } = useSearchStore();
  const navigate = useNavigate();
  const { canBack, canForward, back, forward } = useHistoryNav();
  const user = useAuthStore((s) => s.user);
  const signOut = useAuthStore((s) => s.signOut);

  const handleSignOut = async () => {
    await signOut();
    navigate({ to: '/login' });
  };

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
        <div className="ms-3 flex items-center gap-1">
          <button
            type="button"
            onClick={back}
            disabled={!canBack}
            aria-label={t('nav.back')}
            title={t('nav.back')}
            className="p-2 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronLeft className="h-5 w-5" strokeWidth={1.5} />
          </button>
          <button
            type="button"
            onClick={forward}
            disabled={!canForward}
            aria-label={t('nav.forward')}
            title={t('nav.forward')}
            className="p-2 text-muted-foreground hover:text-foreground transition-colors disabled:opacity-40 disabled:pointer-events-none"
          >
            <ChevronRight className="h-5 w-5" strokeWidth={1.5} />
          </button>
        </div>
        <div className="ms-auto flex items-center gap-1">
          <Link
            to="/history"
            className="p-2 text-muted-foreground hover:text-foreground transition-colors"
            aria-label={t('nav.history')}
          >
            <History className="h-5 w-5" strokeWidth={1.5} />
          </Link>
          <Link
            to="/settings"
            className="p-2 text-muted-foreground hover:text-foreground transition-colors"
            aria-label={t('nav.settings')}
          >
            <Settings className="h-5 w-5" strokeWidth={1.5} />
          </Link>
          <div className="ms-2 flex items-center gap-1 border-s border-border ps-3">
            <span className="text-sm text-muted-foreground">{user?.username}</span>
            <button
              onClick={() => void handleSignOut()}
              className="p-2 text-muted-foreground hover:text-foreground transition-colors"
              aria-label={t('auth.signOut')}
              title={t('auth.signOut')}
            >
              <LogOut className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
}
