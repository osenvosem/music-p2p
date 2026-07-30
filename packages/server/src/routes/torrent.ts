import { Router, type Router as RouterType, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { prepareTorrent } from '../services/torrent.js';
import { searchTorrents, isLive } from '../services/prowlarr.js';
import { saveTorrentLink, getSavedTorrentLink } from '../services/metadata.js';
import { getDb, getSqliteClient, schema } from '../db/index.js';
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
  const sqlite = getSqliteClient();

  // Step 1: Check track_torrent_map
  const trackLink = sqlite.prepare(
    "SELECT * FROM track_torrent_map WHERE track_id = ? ORDER BY created_at DESC LIMIT 1"
  ).get(playRequest.trackId) as { torrentHash: string; fileIndex: number } | undefined;

  if (trackLink) {
    const torrent = db.select().from(schema.torrents).where(eq(schema.torrents.hash, trackLink.torrentHash)).get();
    if (torrent) {
      const magnetUri = torrent.magnetUri || `magnet:?xt=urn:btih:${torrent.hash}`;
      let files = torrent.realFileList ? JSON.parse(torrent.realFileList) : (torrent.filesList ? JSON.parse(torrent.filesList) : []);
      let selectedFileIndex = trackLink.fileIndex;

      if (await isAvailable()) {
        try {
          await addTorrent(magnetUri);
          const realFiles = getActiveTorrentFiles(torrent.hash);
          if (realFiles && realFiles.length > 0) {
            files = realFiles;
            selectedFileIndex = findFileIndex(realFiles, playRequest.trackTitle, playRequest.trackPosition);
          }
          return res.json({
            torrentHash: torrent.hash,
            torrentName: torrent.name,
            files,
            selectedFileIndex,
            magnetUri,
            serverSeed: true,
            streamUrl: `/api/torrent/stream/${torrent.hash}/${selectedFileIndex}`,
            scope: torrent.scope ?? 'album',
            isLive: isLive(torrent.name),
          });
        } catch (e) {
          console.error('[torrent] addTorrent failed:', e);
        }
      }

      return res.json({
        torrentHash: torrent.hash,
        torrentName: torrent.name,
        files,
        selectedFileIndex,
        magnetUri,
        scope: torrent.scope ?? 'album',
        isLive: isLive(torrent.name),
      });
    }
  }

  // Step 2: Check album_torrent_map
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

  // Step 3: Try prepareTorrent (includes discography shortcut)
  if (!cachedRow) {
    let result: PlayResponse | null = await prepareTorrent(playRequest);

    if (!result) {
      // Parallel Prowlarr searches
      const [albumResults, discographyResults] = await Promise.allSettled([
        searchTorrents(`${playRequest.artist} ${playRequest.albumTitle}`, { limit: 10, minSeeders: 1 }),
        searchTorrents(playRequest.artist, { limit: 20, minSeeders: 1 }),
      ]);

      const allResults = [
        ...(albumResults.status === 'fulfilled' ? albumResults.value : []),
        ...(discographyResults.status === 'fulfilled' ? discographyResults.value : []),
      ];

      if (allResults.length > 0) {
        result = await prepareTorrent(playRequest);
      }

      if (!result) {
        return res.status(404).json({ error: 'No suitable torrent found' });
      }

      // Save torrent link
      await saveTorrentLink(
        playRequest.albumTitle,
        playRequest.artist,
        playRequest.trackTitle,
        result.torrentHash,
        result.magnetUri,
        'combined',
        playRequest.albumId,
        playRequest.trackId,
        result.selectedFileIndex
      );

      cachedRow = db.select().from(schema.torrents).where(eq(schema.torrents.hash, result.torrentHash)).get();

      if (cachedRow) {
        db.update(schema.torrents).set({
          metadataSource: 'combined',
          albumTitle: playRequest.albumTitle,
          artistName: playRequest.artist,
        }).where(eq(schema.torrents.hash, result.torrentHash)).run();
      }
    } else {
      // Save from prepareTorrent
      await saveTorrentLink(
        playRequest.albumTitle,
        playRequest.artist,
        playRequest.trackTitle,
        result.torrentHash,
        result.magnetUri,
        'cache',
        playRequest.albumId,
        playRequest.trackId,
        result.selectedFileIndex
      );
      cachedRow = db.select().from(schema.torrents).where(eq(schema.torrents.hash, result.torrentHash)).get();
    }
  }

  if (!cachedRow) {
    return res.status(404).json({ error: 'Torrent not found in database' });
  }

  const magnetUri = cachedRow.magnetUri || `magnet:?xt=urn:btih:${cachedRow.hash}`;

  let serverSeed = false;
  let streamUrl: string | undefined;
  let selectedFileIndex = 0;
  let files = cachedRow.realFileList ? JSON.parse(cachedRow.realFileList) : (cachedRow.filesList ? JSON.parse(cachedRow.filesList) : []);

  if (await isAvailable()) {
    try {
      await addTorrent(magnetUri);
      serverSeed = true;

      const realFiles = getActiveTorrentFiles(cachedRow.hash);
      if (realFiles && realFiles.length > 0) {
        files = realFiles;
        // Update real_file_list in DB for future discography matching
        if (!cachedRow.realFileList) {
          db.update(schema.torrents).set({
            realFileList: JSON.stringify(realFiles),
          }).where(eq(schema.torrents.hash, cachedRow.hash)).run();
        }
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
    scope: cachedRow.scope ?? 'album',
    isLive: isLive(cachedRow.name),
  });
});

export { router as torrentRouter };
