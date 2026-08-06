import { Router, type Router as RouterType, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { prepareTorrent } from '../services/torrent.js';
import { searchTorrents, isLive } from '../services/prowlarr.js';
import { saveTorrentLink, getSavedTorrentLink, getTrackTorrentLink } from '../services/metadata.js';
import { getDb, schema } from '../db/index.js';
import { addTorrent, isAvailable, getActiveTorrentFiles, getActiveHashes, addWebRTCTrackers, setFilePriority, preloadFiles } from '../services/webtorrent-server.js';
import type { PlayRequest, PlayResponse } from '@music-p2p/shared';
import { createChild } from '../logger.js';

const log = createChild('torrent');

const router: RouterType = Router();

function findFileIndex(
  realFiles: { path: string; size: number; index: number }[],
  trackTitle: string,
  trackPosition?: number
): number {
  const mp3Files = realFiles.filter((f) => f.path.toLowerCase().endsWith('.mp3'));
  if (mp3Files.length === 0) return 0;

  // The album/artist name is repeated as a prefix on every file (e.g.
  // "Metallica Ride the Lightning 01 Fight Fire with Fire..."). Strip the
  // common prefix across all files so a track title only matches the file it
  // actually belongs to — otherwise every file "contains" the album title and
  // the first one wins (wrong track).
  const commonPrefix = commonPrefixOf(mp3Files.map((f) => f.path));
  const stripped = mp3Files.map((f) => ({
    file: f,
    name: normalizeForMatch(f.path.slice(commonPrefix.length)),
  }));

  // 1) Match by track number first (most torrents prefix files "01 ", "02 " ...).
  //    The requested trackPosition is 1-indexed, matching the leading number.
  if (trackPosition && trackPosition > 0) {
    const wanted = String(trackPosition);
    const byNum = stripped.find((s) => s.name.startsWith(wanted + ' ') || s.name.startsWith(wanted + '.') || s.name.startsWith(wanted + '-') || s.name.startsWith(wanted + '_'));
    if (byNum) return byNum.file.index;
  }

  // 2) Title match against the album-stripped name.
  const normalized = normalizeForMatch(trackTitle);
  const byTitle = stripped.find((s) => s.name.includes(normalized) || normalized.includes(s.name));
  if (byTitle) return byTitle.file.index;

  // 3) Fall back to track position (1-indexed).
  if (trackPosition && trackPosition > 0) {
    const posIndex = Math.min(trackPosition - 1, mp3Files.length - 1);
    if (posIndex >= 0) return mp3Files[posIndex].index;
  }

  return mp3Files[0].index;
}

function commonPrefixOf(strs: string[]): string {
  if (strs.length === 0) return '';
  let prefix = strs[0];
  for (const s of strs) {
    let i = 0;
    while (i < prefix.length && i < s.length && prefix[i] === s[i]) i++;
    prefix = prefix.slice(0, i);
  }
  return prefix;
}

// Shared with services/torrent.ts normalizeTrackTitle: strip straight and
// typographic quotes plus HTML quote entities so metadata titles (which use
// ’ ‘ “ ”) match torrent file names (which use plain quotes).
function normalizeForMatch(title: string): string {
  return title
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/'|"|[\u2018\u2019\u201A\u201B\u201C\u201D\u201E\u201F\u2032\u2033\u00B4\u0060\u2035\u2036\u02B9\u02BA\u02BC\u02C8\u02DD]/g, '')
    .replace(/&(rsquo|lsquo|ldquo|rdquo|quot|apos|#39|#8217|#8216);/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b\d+\s*[\.\-]\s*/g, '')
    .replace(/[\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

router.post('/play', async (req: Request, res: Response) => {
  try {
    const playRequest: PlayRequest = req.body;

    if (!playRequest.trackTitle || !playRequest.artist) {
      return res.status(400).json({ error: 'trackTitle and artist are required' });
    }

    const db = getDb();

    // Step 1: Check track_torrent_map
    const trackLink = playRequest.trackId
      ? getTrackTorrentLink(playRequest.trackId)
      : null;

    if (trackLink) {
      const torrent = db.select().from(schema.torrents).where(eq(schema.torrents.hash, trackLink.torrentHash)).get();
      if (torrent) {
        const magnetUri = torrent.magnetUri || `magnet:?xt=urn:btih:${torrent.hash}`;
        let files: { path: string; size: number; index: number }[] = [];
        try {
          files = torrent.realFileList ? JSON.parse(torrent.realFileList) : (torrent.filesList ? JSON.parse(torrent.filesList) : []);
        } catch { /* ignore malformed JSON */ }
        let selectedFileIndex = trackLink.fileIndex;

        if (await isAvailable()) {
          // Start seeding in background (non-blocking) so the server acts as a WebRTC peer
          try { addTorrent(magnetUri); } catch (e) {
            log.error({ hash: trackLink.torrentHash, err: (e as Error).message }, 'background addTorrent failed');
          }

          const realFiles = getActiveTorrentFiles(torrent.hash);
          if (realFiles && realFiles.length > 0) {
            files = realFiles;
            selectedFileIndex = findFileIndex(realFiles, playRequest.trackTitle, playRequest.trackPosition);
            setFilePriority(torrent.hash, selectedFileIndex);
          }
        }

        return res.json({
          torrentHash: torrent.hash,
          torrentName: torrent.name,
          files,
          selectedFileIndex,
          magnetUri: addWebRTCTrackers(magnetUri),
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

    let selectedFileIndex = 0;
    let files: { path: string; size: number; index: number }[] = [];
    try {
      files = cachedRow.realFileList ? JSON.parse(cachedRow.realFileList) : (cachedRow.filesList ? JSON.parse(cachedRow.filesList) : []);
    } catch { /* ignore malformed JSON */ }

    if (await isAvailable()) {
      // Check if torrent is already available (from previous request)
      let realFiles = getActiveTorrentFiles(cachedRow.hash);
      if (!realFiles || realFiles.length === 0) {
        // Try to seed with 30s timeout so the server can act as a WebRTC peer
        try {
          await Promise.race([
            addTorrent(magnetUri),
            new Promise((_, reject) => setTimeout(() => reject(new Error('seed timeout')), 30000)),
          ]);
          realFiles = getActiveTorrentFiles(cachedRow.hash);
        } catch (e) {
          // Continue seeding in background
          (async () => {
            try {
              await addTorrent(magnetUri);
              const bgFiles = getActiveTorrentFiles(cachedRow.hash);
              if (bgFiles && bgFiles.length > 0 && !cachedRow.realFileList) {
                db.update(schema.torrents).set({
                  realFileList: JSON.stringify(bgFiles),
                }).where(eq(schema.torrents.hash, cachedRow.hash)).run();
              }
            } catch { /* ignore */ }
           })();
        }
      }

      if (realFiles && realFiles.length > 0) {
        files = realFiles;
        selectedFileIndex = findFileIndex(realFiles, playRequest.trackTitle, playRequest.trackPosition);
        setFilePriority(cachedRow.hash, selectedFileIndex);
      }
    }

    res.json({
      torrentHash: cachedRow.hash,
      torrentName: cachedRow.name,
      files,
      selectedFileIndex,
      magnetUri: addWebRTCTrackers(magnetUri),
      scope: cachedRow.scope ?? 'album',
      isLive: isLive(cachedRow.name),
    });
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
        return res.json({ status: 'cached', torrentHash: cachedTorrent.torrentHash });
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
    const result: PlayResponse | null = await prepareTorrent(playRequest);
    if (!result) {
      return res.status(404).json({ error: 'No suitable torrent found' });
    }

    const magnetUri = addWebRTCTrackers(result.magnetUri);
    const hash = result.torrentHash;

    // Add torrent and start preloading
    if (await isAvailable()) {
      try {
        await Promise.race([
          addTorrent(magnetUri),
          new Promise((_, reject) => setTimeout(() => reject(new Error('preload timeout')), 30000)),
        ]);
        let priorityFileIndex: number | undefined;
        if (trackTitle) {
          const realFiles = getActiveTorrentFiles(hash);
          if (realFiles && realFiles.length > 0) {
            priorityFileIndex = findFileIndex(realFiles, trackTitle, trackPosition);
          }
        }
        preloadFiles(hash, priorityFileIndex);
        res.json({ status: 'preload-started', torrentHash: hash });
      } catch (e) {
        log.warn({ hash, err: (e as Error).message }, 'Preload timed out, continuing in background');
        setFilePriority(hash, 0);
        res.json({ status: 'preload-background', torrentHash: hash });
      }
    } else {
      res.json({ status: 'no-client', torrentHash: hash });
    }
  } catch (error) {
    log.error({ err: (error as Error).message }, '/preload error');
    res.status(500).json({ error: 'Internal server error' });
  }
});

export { router as torrentRouter };
