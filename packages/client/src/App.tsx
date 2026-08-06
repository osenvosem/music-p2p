import { useEffect } from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import { usePlayerStore } from './stores/playerStore';
import { useThemeEffect } from './lib/useTheme';
import { TooltipProvider } from '@/components/ui/tooltip';

function App() {
  const { destroy, initClient } = usePlayerStore();
  useThemeEffect();

  useEffect(() => {
    initClient();
    return () => {
      destroy();
    };
  }, [initClient, destroy]);

  return (
    <TooltipProvider delayDuration={0}>
      <RouterProvider router={router} />
    </TooltipProvider>
  );
}

export default App;
