import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/createApp';
import { closeDb } from '../src/db';
import type { Express } from 'express';

let app: Express;

async function registerUser(agent: ReturnType<typeof request.agent>, username: string, email: string) {
  const res = await agent.post('/api/auth/sign-up/email').send({ username, email, password: 'secret123' });
  expect(res.status).toBe(200);
}

beforeAll(() => { app = createApp(); });
afterAll(() => { closeDb(); });

describe('track likes', () => {
  it('requires auth', async () => {
    expect((await request(app).post('/api/likes').send({ trackId: 't', trackTitle: 'T' })).status).toBe(401);
    expect((await request(app).get('/api/likes')).status).toBe(401);
  });

  it('likes a track, upserts on re-like, and lists newest-first', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'likea', 'likea@example.com');
    const created = await agent.post('/api/likes').send({ trackId: 't1', trackTitle: 'One', trackPosition: 1, albumId: 'a1', albumTitle: 'A', artistName: 'D' });
    expect(created.status).toBe(201);
    expect(Number.isNaN(Date.parse(String(created.body.likedAt)))).toBe(false);
    await agent.post('/api/likes').send({ trackId: 't1', trackTitle: 'One', trackPosition: 1, albumId: 'a1', albumTitle: 'A', artistName: 'D' });
    await agent.post('/api/likes').send({ trackId: 't2', trackTitle: 'Two', artistName: 'D' });
    const list = await agent.get('/api/likes');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.items.map((i: { trackId: string }) => i.trackId)).toEqual(['t2', 't1']);
  });

  it('rejects a body without trackId or trackTitle', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'likeb', 'likeb@example.com');
    expect((await agent.post('/api/likes').send({ trackId: 't' })).status).toBe(400);
    expect((await agent.post('/api/likes').send({ trackTitle: 'T' })).status).toBe(400);
  });

  it('isolates likes between users', async () => {
    const alice = request.agent(app);
    const bob = request.agent(app);
    await registerUser(alice, 'likec', 'likec@example.com');
    await registerUser(bob, 'liked', 'liked@example.com');
    await alice.post('/api/likes').send({ trackId: 'secret', trackTitle: 'Secret' });
    const bobList = await bob.get('/api/likes');
    expect(bobList.body.items).toHaveLength(0);
  });

  it('unlikes an owned track and 404s on foreign/unknown track ids', async () => {
    const owner = request.agent(app);
    await registerUser(owner, 'likee', 'likee@example.com');
    await owner.post('/api/likes').send({ trackId: 't', trackTitle: 'T' });
    const other = request.agent(app);
    await registerUser(other, 'likef', 'likef@example.com');
    expect((await other.delete('/api/likes/t')).status).toBe(404);
    expect((await owner.delete('/api/likes/t')).status).toBe(204);
    expect((await owner.delete('/api/likes/t')).status).toBe(404);
  });
});
