import { useEffect } from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import { usePlayerStore } from './stores/playerStore';
import { useAuthStore } from './stores/authStore';
import { useLikesStore } from './stores/likesStore';
import { useThemeEffect } from './lib/useTheme';
import { TooltipProvider } from '@/components/ui/tooltip';
import i18n, { applyDocumentDirection } from './i18n';

function App() {
  const { destroy, initClient } = usePlayerStore();
  useThemeEffect();
  const user = useAuthStore((s) => s.user);
  const ensureLikesLoaded = useLikesStore((s) => s.ensureLoaded);
  const resetLikes = useLikesStore((s) => s.reset);

  useEffect(() => {
    initClient();
    return () => {
      destroy();
    };
  }, [initClient, destroy]);

  useEffect(() => {
    if (user) {
      void ensureLikesLoaded(user.id);
    } else {
      resetLikes();
    }
  }, [user, ensureLikesLoaded, resetLikes]);

  useEffect(() => {
    applyDocumentDirection(i18n.resolvedLanguage ?? 'en');
    const handle = (lng: string) => applyDocumentDirection(lng);
    i18n.on('languageChanged', handle);
    return () => {
      i18n.off('languageChanged', handle);
    };
  }, []);

  return (
    <TooltipProvider delayDuration={0}>
      <RouterProvider router={router} />
    </TooltipProvider>
  );
}

export default App;
