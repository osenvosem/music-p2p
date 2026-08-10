import { createAuthClient } from 'better-auth/client';
import { usernameClient } from 'better-auth/client/plugins';

// baseURL must be absolute: better-auth parses it with `new URL(url)` and
// rejects relative paths. With the absolute current-origin base URL, Vite's
// `/api` proxy still routes the request to the Express server, so the session
// cookie flows automatically same-origin.
export const authClient = createAuthClient({
  baseURL: `${window.location.origin}/api/auth`,
  plugins: [usernameClient()],
});
