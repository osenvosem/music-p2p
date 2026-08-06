import { Router } from 'express';
import { searchMusic, type SearchType } from '../search.js';
import { createChild } from '../logger.js';

const log = createChild('search');

const VALID_TYPES: ReadonlyArray<SearchType> = ['artist', 'album', 'track'];

export function createSearchRouter(): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    const query = String(req.query.q || '').trim();
    if (!query) return res.status(400).json({ error: 'Search query required' });

    let type: SearchType | undefined;
    if (req.query.type !== undefined) {
      type = String(req.query.type) as SearchType;
      if (!VALID_TYPES.includes(type)) {
        return res.status(400).json({ error: 'Invalid search type' });
      }
    }

    let limit: number | undefined;
    if (req.query.limit !== undefined) {
      limit = Number(req.query.limit);
      if (!Number.isFinite(limit) || limit < 1) {
        return res.status(400).json({ error: 'Invalid limit' });
      }
    }

    try {
      res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.json(await searchMusic(query, { type, limit }));
    } catch (err) {
      log.error({ query, type, err: (err as Error).message }, 'search failed');
      res.status(500).json({ error: 'Search failed' });
    }
  });
  return router;
}
