import { createRootRoute, Outlet } from '@tanstack/react-router';
import { Header } from './components/layout/Header';
import { Player } from './components/player/Player';

export const Route = createRootRoute({
  component: () => (
    <div className="min-h-screen bg-background">
      <Header />
      <main className="pb-32">
        <Outlet />
      </main>
      <Player />
    </div>
  ),
});
