import { createAuthClient } from 'better-auth/client';
import { usernameClient } from 'better-auth/client/plugins';

// baseURL is relative and same-origin: Vite proxies /api to the Express server,
// so the session cookie flows automatically.
export const authClient = createAuthClient({
  baseURL: '/api/auth',
  plugins: [usernameClient()],
});
