import { Router, type Router as RouterType, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { prepareTorrent } from '../services/torrent.js';
import { searchTorrents } from '../services/prowlarr.js';
import { saveTorrentLink, getSavedTorrentLink } from '../services/metadata.js';
import { getDb, schema } from '../db/index.js';
import { addTorrent, isAvailable, getActiveTorrentFiles } from '../services/webtorrent-server.js';
import type { PlayRequest, PlayResponse } from '@music-p2p/shared';

const router: RouterType = Router();

function findFileIndex(
  realFiles: { path: string; size: number; index: number }[],
  trackTitle: string,
  trackPosition?: number
): number {
  const mp3Files = realFiles.filter((f) => f.path.toLowerCase().endsWith('.mp3'));
  if (mp3Files.length === 0) return 0;

  // Try title matching first
  const normalized = trackTitle
    .toLowerCase()
    .replace(/['"]/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b\d+\s*[\.\-]\s*/g, '')
    .replace(/[\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  for (const file of mp3Files) {
    const fileName = file.path
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/['"]/g, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/\b\d+\s*[\.\-]\s*/g, '')
      .replace(/[\-_]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (fileName.includes(normalized) || normalized.includes(fileName)) {
      return file.index;
    }
  }

  // Fall back to track position (1-indexed)
  if (trackPosition && trackPosition > 0) {
    const posIndex = Math.min(trackPosition - 1, mp3Files.length - 1);
    if (posIndex >= 0) return mp3Files[posIndex].index;
  }

  return mp3Files[0].index;
}

router.post('/play', async (req: Request, res: Response) => {
  const playRequest: PlayRequest = req.body;

  if (!playRequest.trackTitle || !playRequest.artist) {
    return res.status(400).json({ error: 'trackTitle and artist are required' });
  }

  const db = getDb();

  // Check for cached torrent link
  const cachedTorrent = getSavedTorrentLink(
    playRequest.albumTitle,
    playRequest.artist,
    playRequest.trackTitle
  );

  let cachedRow = null;
  if (cachedTorrent) {
    cachedRow = db
      .select()
      .from(schema.torrents)
      .where(eq(schema.torrents.hash, cachedTorrent.torrentHash))
      .get();
  }

  // If no cached link, try to find a torrent
  if (!cachedRow) {
    let result: PlayResponse | null = await prepareTorrent(playRequest);

    if (!result) {
      // Search Prowlarr to populate cache
      const searchQueries = [
        `${playRequest.artist} ${playRequest.albumTitle}`,
        `${playRequest.artist} ${playRequest.trackTitle}`,
        playRequest.albumTitle,
      ];

      for (const query of searchQueries) {
        const torrents = await searchTorrents(query, { limit: 10, minSeeders: 1 });
        if (torrents.length > 0) break;
      }

      result = await prepareTorrent(playRequest);
    }

    if (!result) {
      return res.status(404).json({ error: 'No suitable torrent found' });
    }

    // Save the link for future requests
    await saveTorrentLink(
      playRequest.albumTitle,
      playRequest.artist,
      playRequest.trackTitle,
      result.torrentHash,
      result.magnetUri,
      'combined'
    );

    cachedRow = db
      .select()
      .from(schema.torrents)
      .where(eq(schema.torrents.hash, result.torrentHash))
      .get();

    if (cachedRow) {
      db.update(schema.torrents)
        .set({
          metadataSource: 'combined',
          albumTitle: playRequest.albumTitle,
          artistName: playRequest.artist,
        })
        .where(eq(schema.torrents.hash, result.torrentHash))
        .run();
    }
  }

  if (!cachedRow) {
    return res.status(404).json({ error: 'Torrent not found in database' });
  }

  const magnetUri = cachedRow.magnetUri || `magnet:?xt=urn:btih:${cachedRow.hash}`;

  let serverSeed = false;
  let streamUrl: string | undefined;
  let selectedFileIndex = 0;
  let files = cachedRow.filesList ? JSON.parse(cachedRow.filesList) : [];

  if (await isAvailable()) {
    try {
      await addTorrent(magnetUri);
      serverSeed = true;

      // Always use real file list from active torrent
      const realFiles = getActiveTorrentFiles(cachedRow.hash);
      if (realFiles && realFiles.length > 0) {
        files = realFiles;
        selectedFileIndex = findFileIndex(realFiles, playRequest.trackTitle, playRequest.trackPosition);
      }

      streamUrl = `/api/torrent/stream/${cachedRow.hash}/${selectedFileIndex}`;
    } catch (e) {
      console.error('[torrent] addTorrent failed:', e);
    }
  }

  res.json({
    torrentHash: cachedRow.hash,
    torrentName: cachedRow.name,
    files,
    selectedFileIndex,
    magnetUri,
    serverSeed,
    streamUrl,
  });
});

export { router as torrentRouter };
