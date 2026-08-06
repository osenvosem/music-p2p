import { Router } from 'express';
import type { ReplicationStatus } from '../db.js';
import { createChild } from '../logger.js';

const log = createChild('health');

export function createHealthRouter(getStatus: () => Promise<ReplicationStatus>): Router {
  const router = Router();
  router.get('/', async (_req, res) => {
    try {
      const status = await getStatus();
      res.json({ status: 'ok', replication: status });
    } catch (err) {
      log.error({ err: (err as Error).message }, 'health check failed');
      res.status(500).json({ status: 'error', error: (err as Error).message });
    }
  });
  return router;
}
