import { useEffect } from 'react';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router';
import { usePlayerStore } from './stores/playerStore';

function App() {
  const destroy = usePlayerStore((s) => s.destroy);

  useEffect(() => {
    return () => {
      destroy();
    };
  }, [destroy]);

  return <RouterProvider router={router} />;
}

export default App;
