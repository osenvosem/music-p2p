import { betterAuth, type Auth, type BetterAuthOptions } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { username } from 'better-auth/plugins';
import { getDb, schema } from './db/index.js';
import { getCorsOrigins } from './config.js';

// In better-auth 1.6.26 the /sign-up/email endpoint requires a body `name`,
// and the username plugin no longer substitutes it from `username` (the old
// username plugin option that did this is gone). Clients in this app register
// with username+password and never send a display name, so default it to the
// username before the endpoint's body schema runs.
const defaultNameToUsername = createAuthMiddleware(async (ctx) => {
  if (ctx.path === '/sign-up/email' && !ctx.body.name) {
    ctx.body.name = ctx.body.username;
  }
});

// Annotated as `Auth<AppAuthOptions>` (rather than left inferred) so the
// emitted d.ts stays portable: the inferred type references zod v4 internals
// ($strip) that tsc cannot name in a declaration (TS2883). `ReturnType<typeof
// username>` keeps the plugin in the type without inlining its internals.
type AppAuthOptions = BetterAuthOptions & {
  plugins: [ReturnType<typeof username>];
};

export const auth: Auth<AppAuthOptions> = betterAuth<AppAuthOptions>({
  appName: 'Music P2P',
  secret: process.env.BETTER_AUTH_SECRET || 'music-p2p-insecure-dev-secret',
  baseURL: process.env.BETTER_AUTH_URL || 'http://localhost:3001',
  trustedOrigins: getCorsOrigins(),
  database: drizzleAdapter(getDb(), { provider: 'sqlite', schema }),
  session: { expiresIn: 60 * 60 * 24 * 7 },
  emailAndPassword: { enabled: true, minPasswordLength: 4 },
  hooks: {
    before: defaultNameToUsername,
  },
  plugins: [
    username({
      minUsernameLength: 3,
      maxUsernameLength: 20,
    }),
  ],
});