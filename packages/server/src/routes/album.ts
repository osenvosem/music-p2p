import { Router } from 'express';
import { getAlbumById } from '../services/metadata.js';
import type { Album } from '@music-p2p/shared';
import { createChild } from '../logger.js';

const log = createChild('album');

const router: Router = Router();

router.get('/:albumId', async (req, res) => {
  try {
    const album: Album | null = await getAlbumById(req.params.albumId);
    if (!album) return res.status(404).json({ error: 'Album not found' });
    res.json(album);
  } catch (err) {
    log.error({ albumId: req.params.albumId, err: (err as Error).message }, 'Album error');
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

export { router as albumRouter };
