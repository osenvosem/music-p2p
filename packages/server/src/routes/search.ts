import { Router } from 'express';
import { searchMusic } from '../services/metadata.js';
import type { SearchResult } from '@music-p2p/shared';
import { createChild } from '../logger.js';

const log = createChild('search');

const router: Router = Router();

router.get('/', async (req, res) => {
  const query = (req.query.q as string) || '';
  if (!query.trim()) return res.status(400).json({ error: 'Search query required' });
  try {
    const result: SearchResult = await searchMusic(query);
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(result);
  } catch (err) {
    log.error({ query, err: (err as Error).message }, 'Search error');
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

export { router as searchRouter };
