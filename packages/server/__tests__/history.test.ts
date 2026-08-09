import request from 'supertest';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/createApp';
import { closeDb } from '../src/db';
import type { Express } from 'express';

process.env.PLAY_HISTORY_MAX = '3';

let app: Express;

async function registerUser(agent: ReturnType<typeof request.agent>, username: string, email: string) {
  const res = await agent.post('/api/auth/sign-up/email').send({ username, email, password: 'secret123' });
  expect(res.status).toBe(200);
}

beforeAll(() => { app = createApp(); });
afterAll(() => { closeDb(); });

describe('playback history', () => {
  it('records a play event for the signed-in user and lists it newest-first', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'dave', 'dave@example.com');
    const created = await agent.post('/api/history').send({
      trackId: 't1', trackTitle: 'One', trackPosition: 1, albumId: 'a1', albumTitle: 'A', artistName: 'D',
    });
    expect(created.status).toBe(201);
    expect(created.body.playedAt).toBeDefined();
    expect(created.body.playedAt).not.toBe('CURRENT_TIMESTAMP');
    expect(Number.isNaN(Date.parse(String(created.body.playedAt)))).toBe(false);
    const list = await agent.get('/api/history');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);
    expect(list.body.items[0].trackTitle).toBe('One');
  });

  it('requires auth and a valid body', async () => {
    expect((await request(app).post('/api/history').send({ trackId: 't', trackTitle: 'T' })).status).toBe(401);
    const agent = request.agent(app);
    await registerUser(agent, 'eve', 'eve@example.com');
    expect((await agent.post('/api/history').send({ trackId: 't' })).status).toBe(400);
  });

  it('isolates history between users', async () => {
    const alice = request.agent(app);
    const bob = request.agent(app);
    await registerUser(alice, 'alice2', 'alice2@example.com');
    await registerUser(bob, 'bob2', 'bob2@example.com');
    await alice.post('/api/history').send({ trackId: 't1', trackTitle: 'Secret' });
    const bobList = await bob.get('/api/history');
    expect(bobList.body.items).toHaveLength(0);
  });

  it('deletes a single owned entry and 404s on foreign ids', async () => {
    const owner = request.agent(app);
    await registerUser(owner, 'erin', 'erin@example.com');
    const created = await owner.post('/api/history').send({ trackId: 't', trackTitle: 'T' });
    const other = request.agent(app);
    await registerUser(other, 'frank', 'frank@example.com');
    expect((await other.delete(`/api/history/${created.body.id}`)).status).toBe(404);
    expect((await owner.delete(`/api/history/${created.body.id}`)).status).toBe(204);
  });

  it('prunes the oldest entries beyond PLAY_HISTORY_MAX', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'gina', 'gina@example.com');
    for (let i = 0; i < 5; i++) {
      await agent.post('/api/history').send({ trackId: `t${i}`, trackTitle: `T${i}` });
    }
    const list = await agent.get('/api/history');
    expect(list.body.items.map((i: { trackTitle: string }) => i.trackTitle)).toEqual(['T4', 'T3', 'T2']);
  });

  it('clears all history for the user', async () => {
    const agent = request.agent(app);
    await registerUser(agent, 'henry', 'henry@example.com');
    await agent.post('/api/history').send({ trackId: 't', trackTitle: 'T' });
    expect((await agent.delete('/api/history')).status).toBe(204);
    const list = await agent.get('/api/history');
    expect(list.body.items).toHaveLength(0);
  });
});