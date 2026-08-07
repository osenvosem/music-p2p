import { Router, type Router as RouterType, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { prepareTorrent } from '../services/torrent.js';
import { findFileIndex } from '../services/matching.js';
import { searchTorrents, isLive, cacheTorrentFileForHash } from '../services/prowlarr.js';
import { getSavedTorrentLink } from '../services/metadata.js';
import { resolvePlayResponse } from '../services/playback.js';
import { raceWithTimeout } from '../utils/raceWithTimeout.js';
import { getDb, schema } from '../db/index.js';
import { addTorrent, isAvailable, getActiveTorrentFiles, getActiveHashes, addWebRTCTrackers, setFilePriority, preloadFiles, sanitizeTorrentFile } from '../services/webtorrent-server.js';
import type { PlayRequest } from '@music-p2p/shared';
import { createChild } from '../logger.js';

const log = createChild('torrent');

async function preloadRow(hash: string): Promise<{ magnetUri: string | null; torrentFile: string | null }> {
  const row = getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, hash)).get();
  return { magnetUri: row?.magnetUri ?? null, torrentFile: await sanitizeTorrentFile(row?.torrentFile) };
}

const router: RouterType = Router();

router.post('/play', async (req: Request, res: Response) => {
  try {
    const playRequest: PlayRequest = req.body;

    if (!playRequest.trackTitle || !playRequest.artist) {
      return res.status(400).json({ error: 'trackTitle and artist are required' });
    }

    const result = await resolvePlayResponse(playRequest);
    if (!result) {
      return res.status(404).json({ error: 'No suitable torrent found' });
    }
    res.json(result);
  } catch (error) {
    log.error({ err: (error as Error).message }, '/play unhandled error');
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.post('/preload', async (req: Request, res: Response) => {
  try {
    const { artist, albumTitle, trackTitle, trackPosition }: { artist: string; albumTitle: string; trackTitle?: string; trackPosition?: number } = req.body;
    if (!artist || !albumTitle) {
      return res.status(400).json({ error: 'artist and albumTitle are required' });
    }

    // Check if torrent is already active
    const cachedTorrent = getSavedTorrentLink(albumTitle, artist, '');
    if (cachedTorrent) {
      const hash = cachedTorrent.torrentHash.toLowerCase();
      if (getActiveHashes().includes(hash)) {
        cacheTorrentFileForHash(cachedTorrent.torrentHash).catch(() => {});
        return res.json({ status: 'cached', torrentHash: cachedTorrent.torrentHash, ...(await preloadRow(cachedTorrent.torrentHash)) });
      }
      // Cached link exists but the torrent isn't active: seed it in the
      // background and answer without re-searching Prowlarr (the search that
      // cached this link already persisted the torrent row).
      const pre = await preloadRow(hash);
      if (pre.magnetUri) {
        if (await isAvailable()) {
          addTorrent(addWebRTCTrackers(pre.magnetUri)).catch(() => {});
        }
        cacheTorrentFileForHash(hash).catch(() => {});
        return res.json({ status: 'preload-cached', torrentHash: cachedTorrent.torrentHash, ...pre });
      }
    }

    // Search for the album torrent
    const results = await searchTorrents(`${artist} ${albumTitle}`, { limit: 10, minSeeders: 1 });
    if (results.length === 0) {
      return res.status(404).json({ error: 'No torrent found for this album' });
    }

    // Use prepareTorrent to find a matching torrent and save it
    const playRequest: PlayRequest = {
      trackId: '',
      albumId: '',
      trackTitle: '',
      artist,
      albumTitle,
    };
    const result = await prepareTorrent(playRequest);
    if (!result) {
      return res.status(404).json({ error: 'No suitable torrent found' });
    }

    const magnetUri = addWebRTCTrackers(result.magnetUri);
    const hash = result.torrentHash;
    cacheTorrentFileForHash(hash).catch(() => {});

    // Add torrent and start preloading
    if (await isAvailable()) {
      try {
        await raceWithTimeout(addTorrent(magnetUri), 30000, 'preload timeout');
        let priorityFileIndex: number | undefined;
        if (trackTitle) {
          const realFiles = getActiveTorrentFiles(hash);
          if (realFiles && realFiles.length > 0) {
            priorityFileIndex = findFileIndex(realFiles, trackTitle, trackPosition);
          }
        }
        preloadFiles(hash, priorityFileIndex);
        res.json({ status: 'preload-started', torrentHash: hash, ...(await preloadRow(hash)) });
      } catch (e) {
        log.warn({ hash, err: (e as Error).message }, 'Preload timed out, continuing in background');
        setFilePriority(hash, 0);
        res.json({ status: 'preload-background', torrentHash: hash, ...(await preloadRow(hash)) });
      }
    } else {
      res.json({ status: 'no-client', torrentHash: hash, ...(await preloadRow(hash)) });
    }
  } catch (error) {
    log.error({ err: (error as Error).message }, '/preload error');
    res.status(500).json({ error: 'Internal server error' });
  }
});

export { router as torrentRouter };
