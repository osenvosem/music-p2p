import { Router } from 'express';
import type { ReplicationStatus } from '../db.js';

export function createHealthRouter(getStatus: () => Promise<ReplicationStatus>): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    try {
      const status = await getStatus();
      res.json({ status: 'ok', replication: status });
    } catch (err) {
      console.error('[health]', err);
      res.status(500).json({ status: 'error', error: (err as Error).message });
    }
  });
  return router;
}
