import { createRootRoute, Outlet } from '@tanstack/react-router';
import { Header } from './components/layout/Header';
import { Player } from './components/player/Player';
import { Toaster } from './components/ui/sonner';

export const Route = createRootRoute({
  component: () => (
    <div className="h-screen overflow-hidden bg-background">
      <Header />
      <main className="overflow-y-auto" style={{ height: 'calc(100vh - 3.5rem)' }}>
        <Outlet />
      </main>
      <Player />
      <Toaster />
    </div>
  ),
});
