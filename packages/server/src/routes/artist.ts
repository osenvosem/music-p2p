import { Router } from 'express';
import { getArtist, getAlbum } from '../services/metadata.js';
import type { Artist, Album } from '@music-p2p/shared';

const router: Router = Router();

router.get('/:id', async (req, res) => {
  try {
    const artist: Artist | null = await getArtist(req.params.id);
    if (!artist) return res.status(404).json({ error: 'Artist not found' });
    res.json(artist);
  } catch (err) {
    console.error('Artist error:', err);
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

router.get('/:id/albums/:albumId', async (req, res) => {
  try {
    const album: Album | null = await getAlbum(req.params.id, req.params.albumId);
    if (!album) return res.status(404).json({ error: 'Album not found' });
    res.json(album);
  } catch (err) {
    console.error('Album error:', err);
    res.status(503).json({ error: 'Metadata service unavailable' });
  }
});

export { router as artistRouter };
