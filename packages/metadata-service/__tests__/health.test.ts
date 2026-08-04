import { describe, it, expect, vi } from 'vitest';
import { createHealthRouter } from '../src/routes/health.js';
import { getReplicationStatus } from '../src/db.js';
import { mountRoutes } from '../src/app.js';

vi.mock('../src/db.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/db.js')>();
  return {
    ...actual,
    getReplicationStatus: vi.fn(),
  };
});

describe('health router', () => {
  it('returns ok with replication lag', async () => {
    (getReplicationStatus as ReturnType<typeof vi.fn>).mockResolvedValue({
      schemaSequence: 2125,
      replicationSequence: 123456,
      lastReplicationDate: '2026-08-04 10:00:00',
      lagSeconds: 3600,
    });
    mountRoutes();
    const { app } = await import('../src/app.js');
    const server = app.listen(0);
    const { port } = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
    server.close();
    expect(res.status).toBe('ok');
    expect(res.replication.replicationSequence).toBe(123456);
  });
});
