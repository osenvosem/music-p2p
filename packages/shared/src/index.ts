export * from './types';
export {
  normalizeTrackTitle,
  stripLeadingTags,
  calculateMatchScore,
  commonPrefixOf,
  scoreTorrentForAlbum,
  formatScore,
  findMatchingFileIndex,
  findFileIndex,
} from './matching';
export type { TorrentStreamFileLike } from './matching';
