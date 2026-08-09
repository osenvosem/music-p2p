import { eq } from 'drizzle-orm';
import { getDb, schema } from '../db/index.js';
import { auth } from '../auth.js';
import { createChild } from '../logger.js';

const log = createChild('seed');

export async function seedDemoUser(): Promise<void> {
  const existing = getDb().select().from(schema.user).where(eq(schema.user.username, 'demo')).get();
  if (existing) return;
  try {
    // `name` is required by the /sign-up/email body schema in better-auth
    // 1.6.26 (the auth config hooks default it to the username server-side,
    // so this is just for the statically-checked call site).
    await auth.api.signUpEmail({
      body: { username: 'demo', email: 'demo@example.com', password: 'demo', name: 'demo' },
    });
    log.info('Seeded demo user (demo/demo)');
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'Demo user seed failed');
  }
}