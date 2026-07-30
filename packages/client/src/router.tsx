import { createRouter, createRoute } from '@tanstack/react-router';
import { Route as rootRoute } from './__root';
import { SearchPage } from './components/search/SearchPage';
import { ArtistPage } from './components/artist/ArtistPage';
import { AlbumPage } from './components/album/AlbumPage';

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: SearchPage,
});

const artistRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'artist/$id',
  component: ArtistPage,
});

const albumRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: 'album/$id',
  component: AlbumPage,
});

const routeTree = rootRoute.addChildren([indexRoute, artistRoute, albumRoute]);

const router = createRouter({
  routeTree,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export { router, artistRoute, albumRoute };
