import { useEffect } from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import { usePlayerStore } from './stores/playerStore';

function App() {
  const { destroy, initClient } = usePlayerStore();

  useEffect(() => {
    initClient();
    return () => {
      destroy();
    };
  }, [initClient, destroy]);

  return <RouterProvider router={router} />;
}

export default App;
