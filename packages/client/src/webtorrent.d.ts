declare module 'webtorrent' {
  class WebTorrent {
    constructor(opts?: any);

    add(
      torrentId: string,
      opts?: any,
      ontorrent?: (torrent: WebTorrent.Torrent) => void
    ): WebTorrent.Torrent;
    get(hash: string): WebTorrent.Torrent | null;
    remove(hash: string): void;
    destroy(): void;
    on(event: string, callback: (...args: any[]) => void): void;
    createServer(opts?: { controller: any }): WebTorrent.Server;
  }

  namespace WebTorrent {
    interface TorrentFile {
      name: string;
      length: number;
      path: string;
      stream: () => NodeJS.ReadableStream;
      renderTo: (elem: HTMLMediaElement, opts?: { autoplay?: boolean; mediaType?: string }) => void;
    }

    interface Torrent {
      infoHash: string;
      magnetURI: string;
      files: TorrentFile[];
      on(event: string, callback: (...args: any[]) => void): void;
    }

    interface Server {
      close: () => void;
    }

    type Client = WebTorrent;
  }

  export = WebTorrent;
}
