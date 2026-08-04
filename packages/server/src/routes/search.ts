import { Router, type Router as RouterType, Request, Response } from 'express';
import { searchMusic } from '../services/metadata.js';
import { localizeSearchResult } from '../services/images.js';
import type { SearchResult } from '@music-p2p/shared';

const router: RouterType = Router();

router.get('/', async (_req: Request, res: Response) => {
  const query = (_req.query.q as string) || '';

  if (!query.trim()) {
    return res.status(400).json({ error: 'Search query required' });
  }

  try {
    const result: SearchResult = await searchMusic(query);
    const localized = await localizeSearchResult(result);
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(localized);
  } catch (error) {
    console.error('Search error:', error);
    res.status(500).json({ error: 'Search failed' });
  }
});

export { router as searchRouter };
