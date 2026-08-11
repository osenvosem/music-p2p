import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, initDb, closeDb, schema } from '../src/db';
import { auth } from '../src/auth';
import { seedDemoUser } from '../src/services/seed';

describe('better-auth instance', () => {
  beforeAll(() => { initDb(); });
  afterAll(() => { closeDb(); });

  it('signs up a user with username and email', async () => {
    const res = await auth.api.signUpEmail({ body: { username: 'carol', email: 'carol@example.com', password: 'secret123' } });
    expect(res.user.username).toBe('carol');
    expect(res.user.email).toBe('carol@example.com');
  });

  it('accepts the client placeholder email domain (music-p2p.app)', async () => {
    // The client sends `username@music-p2p.app` when no email is provided.
    // It must stay a valid dotted domain — `@localhost` is rejected.
    const res = await auth.api.signUpEmail({ body: { username: 'clientplaceholder', email: 'clientplaceholder@music-p2p.app', password: 'secret123' } });
    expect(res.user.email).toBe('clientplaceholder@music-p2p.app');
    await expect(
      auth.api.signUpEmail({ body: { username: 'clientplaceholder2', email: 'clientplaceholder2@localhost', password: 'secret123' } })
    ).rejects.toThrow(/email/i);
  });

  it('signs in with username and returns a session cookie', async () => {
    // better-auth 1.6.26's direct API only returns the response headers when
    // returnHeaders is set; without it the call resolves to the plain body.
    const res = await auth.api.signInUsername({ body: { username: 'carol', password: 'secret123' }, returnHeaders: true });
    const setCookie = (res.headers as Headers).get('set-cookie');
    expect(setCookie).toBeDefined();
    const cookie = String(setCookie).split(';')[0];
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.username).toBe('carol');
  });

  it('seeds the demo user idempotently', async () => {
    await seedDemoUser();
    await seedDemoUser();
    const rows = getDb().select().from(schema.user).where(eq(schema.user.username, 'demo')).all();
    expect(rows).toHaveLength(1);
    const signin = await auth.api.signInUsername({ body: { username: 'demo', password: 'demo' }, returnHeaders: true });
    expect((signin.headers as Headers).get('set-cookie')).toBeDefined();
  });
});
