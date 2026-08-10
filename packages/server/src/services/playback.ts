import { eq } from 'drizzle-orm';
import { prepareTorrent } from './torrent.js';
import { searchTorrents, isLive, isSuitableAudioTitle, cacheTorrentFileForHash } from './prowlarr.js';
import { saveTorrentLink, getTrackTorrentLink, getSavedTorrentLink } from './metadata.js';
import { addTorrent, isAvailable, getActiveTorrentFiles, setFilePriority, sanitizeTorrentFile } from './webtorrent-server.js';
import { addWebRTCTrackers } from './trackers.js';
import { findFileIndex } from './matching.js';
import { getDb, schema } from '../db/index.js';
import type { PlayRequest, PlayResponse } from '@music-p2p/shared';
import { createChild } from '../logger.js';

const log = createChild('playback');

interface TorrentRow {
  hash: string;
  name: string;
  scope: string | null;
  realFileList: string | null;
  filesList: string | null;
  magnetUri: string | null;
  torrentFile: string | null;
}

async function buildResponse(
  torrent: TorrentRow,
  trackTitle: string,
  trackPosition?: number,
  knownFileIndex?: number
): Promise<PlayResponse> {
  const magnetUri = torrent.magnetUri || `magnet:?xt=urn:btih:${torrent.hash}`;

  let files: PlayResponse['files'] = [];
  try {
    files = torrent.realFileList ? JSON.parse(torrent.realFileList) : (torrent.filesList ? JSON.parse(torrent.filesList) : []);
  } catch { /* ignore malformed JSON */ }

  let selectedFileIndex = knownFileIndex ?? 0;

  if (await isAvailable()) {
    const seedPromise = addTorrent(magnetUri).catch((e) => {
      log.warn({ hash: torrent.hash, err: (e as Error)?.message }, 'background addTorrent failed');
    });

    const live = getActiveTorrentFiles(torrent.hash);
    if (live && live.length > 0) {
      files = live;
      selectedFileIndex = knownFileIndex ?? findFileIndex(live, trackTitle, trackPosition);
      setFilePriority(torrent.hash, selectedFileIndex);
      if (!torrent.realFileList) {
        getDb().update(schema.torrents).set({ realFileList: JSON.stringify(live) })
          .where(eq(schema.torrents.hash, torrent.hash)).run();
      }
    } else {
      if (knownFileIndex === undefined) {
        selectedFileIndex = findFileIndex(files, trackTitle, trackPosition);
      }
      // Answer immediately with the best-known list; the client resolves the
      // real index from its own torrent files. Cache realFileList once the
      // background seed learns the real files so future requests are warm.
      seedPromise.then(() => {
        try {
          const learned = getActiveTorrentFiles(torrent.hash);
          if (learned && learned.length > 0 && !getDb().select().from(schema.torrents).where(eq(schema.torrents.hash, torrent.hash)).get()?.realFileList) {
            getDb().update(schema.torrents).set({ realFileList: JSON.stringify(learned) })
              .where(eq(schema.torrents.hash, torrent.hash)).run();
          }
        } catch { /* ignore */ }
      });
    }
  }

  if (!torrent.torrentFile) {
    cacheTorrentFileForHash(torrent.hash).catch(() => {});
  }

  return {
    torrentHash: torrent.hash,
    torrentName: torrent.name,
    files,
    selectedFileIndex,
    magnetUri: addWebRTCTrackers(magnetUri),
    torrentFile: await sanitizeTorrentFile(torrent.torrentFile),
    scope: (torrent.scope as PlayResponse['scope']) ?? 'album',
    isLive: isLive(torrent.name),
  };
}

export async function resolvePlayResponse(playRequest: PlayRequest): Promise<PlayResponse | null> {
  const db = getDb();

  const trackLink = playRequest.trackId ? getTrackTorrentLink(playRequest.trackId) : null;
  if (trackLink) {
    const torrent = db.select().from(schema.torrents).where(eq(schema.torrents.hash, trackLink.torrentHash)).get() as unknown as TorrentRow | undefined;
    if (torrent && isSuitableAudioTitle(torrent.name)) {
      return buildResponse(torrent, playRequest.trackTitle, playRequest.trackPosition, trackLink.fileIndex);
    }
    if (torrent) {
      log.warn({ hash: torrent.hash, name: torrent.name }, 'Discarding stale unsuitable track_torrent_map entry');
    }
  }

  const cached = getSavedTorrentLink(playRequest.albumTitle, playRequest.artist, playRequest.trackTitle);
  let cachedRow = cached
    ? db.select().from(schema.torrents).where(eq(schema.torrents.hash, cached.torrentHash)).get() as unknown as TorrentRow | undefined
    : undefined;

  // Validate the cached link: if it points to an unsuitable torrent (film,
  // documentary, soundtrack, etc.), discard it and fall through to a fresh search.
  if (cachedRow && !isSuitableAudioTitle(cachedRow.name)) {
    log.warn({ hash: cachedRow.hash, name: cachedRow.name }, 'Discarding stale unsuitable cached torrent');
    cachedRow = undefined;
  }

  if (!cachedRow) {
    let result: PlayResponse | null = await prepareTorrent(playRequest);

    let searched = false;
    if (!result) {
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
        searched = true;
      }
    }

    if (!result) return null;

    await saveTorrentLink(
      playRequest.albumTitle,
      playRequest.artist,
      playRequest.trackTitle,
      result.torrentHash,
      result.magnetUri,
      searched ? 'combined' : 'cache',
      playRequest.albumId,
      playRequest.trackId,
      result.selectedFileIndex
    );

    cachedRow = db.select().from(schema.torrents).where(eq(schema.torrents.hash, result.torrentHash)).get() as unknown as TorrentRow | undefined;
    if (cachedRow) {
      db.update(schema.torrents).set({
        metadataSource: searched ? 'combined' : 'cache',
        albumTitle: playRequest.albumTitle,
        artistName: playRequest.artist,
      }).where(eq(schema.torrents.hash, result.torrentHash)).run();
    }
  }

  if (!cachedRow) return null;

  return buildResponse(cachedRow, playRequest.trackTitle, playRequest.trackPosition);
}
