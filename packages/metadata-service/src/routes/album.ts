import { Router } from 'express';
import { getAlbum } from '../album.js';
import { createChild } from '../logger.js';

const log = createChild('album');
const GID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAlbumRouter(): Router {
  const router = Router();

  router.get('/:albumId', async (req, res) => {
    if (!GID_RE.test(req.params.albumId)) {
      return res.status(400).json({ error: 'Invalid album id' });
    }
    try {
      const album = await getAlbum(req.params.albumId);
      if (!album) return res.status(404).json({ error: 'Album not found' });
      res.json(album);
    } catch (err) {
      log.error({ albumId: req.params.albumId, err: (err as Error).message }, 'failed to fetch album');
      res.status(500).json({ error: 'Failed to fetch album' });
    }
  });

  return router;
}
