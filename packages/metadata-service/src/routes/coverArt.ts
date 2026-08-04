import { Router } from 'express';
import { serveCoverArt } from '../coverArt.js';

export function createCoverArtRouter(): Router {
  const router = Router();
  router.get('/:kind/:gid/:size', async (req, res) => {
    const kind = req.params.kind as 'release' | 'release-group';
    if (kind !== 'release' && kind !== 'release-group') {
      return res.status(400).json({ error: 'Invalid kind' });
    }
    const result = await serveCoverArt(kind, req.params.gid, req.params.size);
    if (result.status !== 200) return res.status(result.status).json({ error: 'Cover art unavailable' });
    res.set('Cache-Control', 'public, max-age=31536000, immutable');
    res.type(result.contentType as string);
    res.send(result.body);
  });
  return router;
}
