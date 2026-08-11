export interface TrackSearchResult {
  id: string;
  title: string;
  albumId: string;
  albumTitle: string;
  albumImageUrl?: string;
  artistName: string;
  artistId: string;
  position: number;
  duration?: string;
  musicbrainzId?: string;
  source: string;
}

export interface SearchResult {
  query: string;
  tracks: TrackSearchResult[];
  artists: MusicResult[];
  albums: MusicResult[];
  source: string;
}

export interface MusicResult {
  type: 'artist' | 'album' | 'track' | 'release';
  id: string;
  name: string;
  artist?: string;
  artistId?: string;
  albumId?: string;
  albumTitle?: string;
  albumImageUrl?: string;
  year?: string;
  format?: string;
  label?: string;
  coverArt?: string;
  position?: number;
  duration?: string;
  source: string;
  musicbrainzId?: string;
  discogsId?: string;
}

export interface Artist {
  id: string;
  name: string;
  source: string;
  aliases?: string[];
  realName?: string;
  genres?: string[];
  memberOf?: ArtistMember[];
  discography?: Album[];
  imageUrl?: string;
  musicbrainzId?: string;
  discogsId?: string;
}

export interface ArtistMember {
  name: string;
  id: string;
}

export type ReleaseType =
  | 'album'
  | 'ep'
  | 'single'
  | 'live'
  | 'compilation'
  | 'soundtrack'
  | 'demo'
  | 'remix'
  | 'djmix'
  | 'mixtape'
  | 'spokenword'
  | 'interview'
  | 'audiobook'
  | 'broadcast'
  | 'other';

export interface Album {
  id: string;
  title: string;
  source: string;
  artist: string;
  artistId: string;
  year?: string;
  format?: string;
  label?: string;
  tracklist: Track[];
  imageUrl?: string;
  barcode?: string;
  musicbrainzId?: string;
  discogsId?: string;
  type?: ReleaseType;
}

export interface Track {
  id: string;
  title: string;
  position: number;
  duration?: string;
  type_: 'track' | 'tracklist';
  magnetUri?: string;
  torrentHash?: string;
  source?: string;
  musicbrainzId?: string;
  discogsId?: string;
}

export interface TorrentResult {
  hash: string;
  name: string;
  size: number;
  seeders: number;
  leechers: number;
  files: TorrentFile[];
  magnetUri?: string;
  contentType: string;
}

export interface TorrentFile {
  path: string;
  size: number;
  index: number;
}

export interface PlayRequest {
  trackId: string;
  albumId: string;
  trackTitle: string;
  artist: string;
  albumTitle: string;
  trackPosition?: number;
}

export interface PlayResponse {
  torrentHash: string;
  torrentName: string;
  files: TorrentStreamFile[];
  selectedFileIndex: number;
  magnetUri: string;
  torrentFile?: string | null;
  scope?: 'album' | 'discography' | 'single';
  isLive?: boolean;
}

export interface TorrentStreamFile {
  path: string;
  size: number;
  index: number;
}

export interface PlayHistoryEntry {
  id: number;
  trackId: string;
  trackTitle: string;
  trackPosition: number | null;
  albumId: string | null;
  albumTitle: string | null;
  artistName: string | null;
  albumImageUrl: string | null;
  playedAt: string;
}

export interface TrackLikeEntry {
  id: number;
  trackId: string;
  trackTitle: string;
  trackPosition: number | null;
  albumId: string | null;
  albumTitle: string | null;
  artistName: string | null;
  albumImageUrl: string | null;
  likedAt: string;
}

export interface AlbumTorrentLink {
  albumId: string;
  trackId: string;
  torrentHash: string;
  magnetUri: string;
  fileIndex?: number;
  albumFileStart?: number;
  albumFileEnd?: number;
  source: string;
}
