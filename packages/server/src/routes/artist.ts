import { Router, type Router as RouterType, Request, Response } from 'express';
import { getArtist, getAlbum } from '../services/metadata.js';
import { localizeArtist, localizeAlbum } from '../services/images.js';
import type { Artist, Album } from '@music-p2p/shared';

const router: RouterType = Router();

router.get('/:id', async (req: Request, res: Response) => {
  const id = req.params.id as string;

  try {
    const artist: Artist | null = await getArtist(id);

    if (!artist) {
      return res.status(404).json({ error: 'Artist not found' });
    }

    res.json(await localizeArtist(artist));
  } catch (error) {
    console.error('Artist error:', error);
    res.status(500).json({ error: 'Failed to fetch artist' });
  }
});

router.get('/:id/albums/:albumId', async (req: Request, res: Response) => {
  const id = req.params.id as string;
  const albumId = req.params.albumId as string;

  try {
    const album: Album | null = await getAlbum(id, albumId);

    if (!album) {
      return res.status(404).json({ error: 'Album not found' });
    }

    res.json(await localizeAlbum(album));
  } catch (error) {
    console.error('Album error:', error);
    res.status(500).json({ error: 'Failed to fetch album' });
  }
});

export { router as artistRouter };
