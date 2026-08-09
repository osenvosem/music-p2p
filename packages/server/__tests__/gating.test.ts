import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/createApp';
import { closeDb } from '../src/db';
import type { Express } from 'express';

let app: Express;
let agent: ReturnType<typeof request.agent>;

beforeAll(() => { app = createApp(); agent = request.agent(app); });
afterAll(() => { closeDb(); });

describe('auth gating', () => {
  it('keeps /health and /api/auth public', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
    expect((await request(app).get('/api/auth/ok')).status).toBe(200);
  });

  it('returns 401 for gated routes without a session', async () => {
    const res = await request(app).get('/api/torrent/status');
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('Unauthorized');
  });

  it('serves gated routes after signing up', async () => {
    const signup = await agent.post('/api/auth/sign-up/email').send({
      username: 'alice',
      email: 'alice@example.com',
      password: 'secret123',
    });
    expect(signup.status).toBe(200);
    const res = await agent.get('/api/torrent/status');
    expect(res.status).toBe(200);
  });
});
