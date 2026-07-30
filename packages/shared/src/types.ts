export interface SearchResult {
  query: string;
  results: MusicResult[];
  source: string;
}

export interface MusicResult {
  type: 'artist' | 'album' | 'release';
  id: string;
  name: string;
  artist?: string;
  year?: string;
  format?: string;
  label?: string;
  coverArt?: string;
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
  serverSeed?: boolean;
  streamUrl?: string;
}

export interface TorrentStreamFile {
  path: string;
  size: number;
  index: number;
}

export interface MetadataProvider {
  searchMusic(query: string): Promise<SearchResult>;
  getArtist(id: string): Promise<Artist | null>;
  getAlbum(albumId: string): Promise<Album | null>;
  getProviderName(): string;
}

export interface AlbumTorrentLink {
  albumId: string;
  trackId: string;
  torrentHash: string;
  magnetUri: string;
  artistName: string;
  albumTitle: string;
  trackTitle: string;
  source: string;
}
