import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDb, getSqliteClient, initDb, closeDb, dbPathReset, schema } from '../src/db';

describe('auth schema', () => {
  beforeEach(() => { closeDb(); dbPathReset(); initDb(); });
  afterEach(() => { closeDb(); });

  it('creates the Better Auth tables and play_history', () => {
    const client = getSqliteClient();
    const tables = client.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[];
    const names = tables.map((t) => t.name);
    expect(names).toContain('user');
    expect(names).toContain('session');
    expect(names).toContain('account');
    expect(names).toContain('verification');
    expect(names).toContain('play_history');
  });

  it('enforces the play_history → user foreign key', () => {
    const db = getDb();
    expect(() => {
      db.insert(schema.playHistory).values({ userId: 'missing-user', trackId: 't', trackTitle: 'T' }).run();
    }).toThrow();
    db.insert(schema.user).values({ id: 'u1', name: 'U', email: 'u1@example.com', username: 'u1' }).run();
    const row = db.insert(schema.playHistory).values({ userId: 'u1', trackId: 't', trackTitle: 'T' }).returning().get();
    expect(row.id).toBeDefined();
  });

  it('enforces unique usernames', () => {
    const db = getDb();
    // NOTE: do NOT use 'demo' here. This test leaves its rows in the shared temp
    // DB file, and auth.test.ts expects a demo user it can sign in with — a raw
    // passwordless 'demo' row would make seedDemoUser skip seeding and break
    // the demo/demo sign-in assertion depending on file ordering.
    db.insert(schema.user).values({ id: 'u1', name: 'U', email: 'a@example.com', username: 'duo' }).run();
    expect(() => {
      db.insert(schema.user).values({ id: 'u2', name: 'U', email: 'b@example.com', username: 'duo' }).run();
    }).toThrow();
  });
});