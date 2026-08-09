import { createRouter, createRoute } from '@tanstack/react-router';
import { Route as rootRoute } from './__root';
import { SearchPage } from './components/search/SearchPage';
import { ArtistPage } from './components/artist/ArtistPage';
import { AlbumPage } from './components/album/AlbumPage';
import { SettingsPage } from './components/settings/SettingsPage';
import { LoginPage } from './components/auth/LoginPage';
import { RegisterPage } from './components/auth/RegisterPage';
import { HistoryPage } from './components/history/HistoryPage';
import { requireAuthBeforeLoad, guestOnlyBeforeLoad } from './lib/routeGuards';

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', beforeLoad: requireAuthBeforeLoad, component: SearchPage });
const artistRoute = createRoute({ getParentRoute: () => rootRoute, path: 'artist/$id', beforeLoad: requireAuthBeforeLoad, component: ArtistPage });
const albumRoute = createRoute({ getParentRoute: () => rootRoute, path: 'album/$id', beforeLoad: requireAuthBeforeLoad, component: AlbumPage });
const settingsRoute = createRoute({ getParentRoute: () => rootRoute, path: 'settings', beforeLoad: requireAuthBeforeLoad, component: SettingsPage });
const historyRoute = createRoute({ getParentRoute: () => rootRoute, path: 'history', beforeLoad: requireAuthBeforeLoad, component: HistoryPage });
const loginRoute = createRoute({ getParentRoute: () => rootRoute, path: 'login', beforeLoad: guestOnlyBeforeLoad, component: LoginPage });
const registerRoute = createRoute({ getParentRoute: () => rootRoute, path: 'register', beforeLoad: guestOnlyBeforeLoad, component: RegisterPage });

const routeTree = rootRoute.addChildren([indexRoute, artistRoute, albumRoute, settingsRoute, historyRoute, loginRoute, registerRoute]);

const router = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export { router, artistRoute, albumRoute, settingsRoute };