export * from './types';
export {
  normalizeTrackTitle,
  stripLeadingTags,
  calculateMatchScore,
  commonPrefixOf,
  scoreTorrentForAlbum,
  findMatchingFileIndex,
  findFileIndex,
} from './matching';
export type { TorrentStreamFileLike } from './matching';
