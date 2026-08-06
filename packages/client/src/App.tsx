import { useEffect } from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import { usePlayerStore } from './stores/playerStore';
import { TooltipProvider } from '@/components/ui/tooltip';

function App() {
  const { destroy, initClient } = usePlayerStore();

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
