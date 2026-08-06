import { Router } from 'express';
import { getArtist } from '../artist.js';
import { getAlbum } from '../album.js';
import { createChild } from '../logger.js';

const log = createChild('artist');
const GID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createArtistRouter(): Router {
  const router = Router();

  router.get('/:mbid', async (req, res) => {
    if (!GID_RE.test(req.params.mbid)) {
      return res.status(400).json({ error: 'Invalid artist id' });
    }
    try {
      const artist = await getArtist(req.params.mbid);
      if (!artist) return res.status(404).json({ error: 'Artist not found' });
      res.json(artist);
    } catch (err) {
      log.error({ mbid: req.params.mbid, err: (err as Error).message }, 'failed to fetch artist');
      res.status(500).json({ error: 'Failed to fetch artist' });
    }
  });

  router.get('/:mbid/albums/:albumId', async (req, res) => {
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
