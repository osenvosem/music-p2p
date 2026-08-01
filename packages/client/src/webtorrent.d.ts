declare module 'webtorrent' {
  class WebTorrent {
    constructor(opts?: any);

    add(
      torrentId: string,
      opts?: any,
      ontorrent?: (torrent: WebTorrent.Torrent) => void
    ): WebTorrent.Torrent;
    get(hash: string): WebTorrent.Torrent | null;
    remove(hash: string | WebTorrent.Torrent, opts?: any): void;
    destroy(): void;
    on(event: string, callback: (...args: any[]) => void): void;
    createServer(opts?: { controller: any }): WebTorrent.Server;
    torrents: WebTorrent.Torrent[];
  }

  namespace WebTorrent {
    interface BitField {
      buffer: Uint8Array;
      get(index: number): boolean;
      setAll(on: boolean): void;
    }

    interface Wire {
      peerPieces: BitField;
    }

    interface TorrentFile {
      name: string;
      length: number;
      path: string;
      index: number;
      offset: number;
      _startPiece: number;
      _endPiece: number;
      stream: () => NodeJS.ReadableStream;
      renderTo: (elem: HTMLMediaElement, opts?: { autoplay?: boolean; mediaType?: string }) => void;
      select(priority?: number, from?: number, to?: number): void;
    }

    interface Torrent {
      infoHash: string;
      magnetURI: string;
      name: string;
      files: TorrentFile[];
      pieces: { length: number }[];
      pieceLength: number;
      bitfield: BitField;
      wires: Wire[];
      progress: number;
      downloaded: number;
      uploaded: number;
      length: number;
      numPeers: number;
      downloadSpeed: number;
      uploadSpeed: number;
      on(event: string, callback: (...args: any[]) => void): void;
      select(start: number, end: number, priority?: number): void;
      deselect(start: number, end: number): void;
    }

    interface Server {
      close: () => void;
    }

    type Client = WebTorrent;
  }

  export = WebTorrent;
}
