import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import axios from 'axios';
import { downloadAndCacheTorrentFile } from '../src/services/prowlarr.js';

vi.mock('axios');

const mockedAxios = vi.mocked(axios.get);

const MAGNET_LOCATION =
  'magnet:?xt=urn:btih:C8F2048BC3CBA4731E751EDA105AD19BD1A23BDC&dn=test';

describe('downloadAndCacheTorrentFile', () => {
  beforeEach(() => {
    mockedAxios.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should extract the infoHash from a magnet redirect', async () => {
    mockedAxios.mockResolvedValueOnce({
      status: 301,
      headers: { location: MAGNET_LOCATION },
      data: Buffer.alloc(0),
    } as any);

    const result = await downloadAndCacheTorrentFile('http://prowlarr/download');

    expect(result).toEqual({
      hash: 'c8f2048bc3cba4731e751eda105ad19bd1a23bdc',
      buffer: null,
    });
    expect(mockedAxios).toHaveBeenCalledWith(
      'http://prowlarr/download',
      expect.objectContaining({ maxRedirects: 0 })
    );
  });

  it('should preserve the full magnet URI (with its trackers) from a magnet redirect', async () => {
    const magnetWithTrackers =
      'magnet:?xt=urn:btih:C8F2048BC3CBA4731E751EDA105AD19BD1A23BDC&dn=test' +
      '&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce' +
      '&tr=http%3A%2F%2Ftracker.ipv6tracker.ru%3A80%2Fannounce';
    mockedAxios.mockResolvedValueOnce({
      status: 301,
      headers: { location: magnetWithTrackers },
      data: Buffer.alloc(0),
    } as any);

    const result = await downloadAndCacheTorrentFile('http://prowlarr/download');

    expect(result).not.toBeNull();
    expect(result!.hash).toBe('c8f2048bc3cba4731e751eda105ad19bd1a23bdc');
    // The tracker list must survive so the swarm is reachable at playback time.
    expect(result!.magnetUri).toBe(magnetWithTrackers);
  });

  it('should follow http redirects to a torrent file', async () => {
    const announce = 'udp://tracker.openbittorrent.com:80/announce';
    const pieces = '0'.repeat(40);
    const torrentBytes = Buffer.from(
      `d8:announce${announce.length}:${announce}4:infod4:name5:hello12:piece lengthi16384e6:pieces40:${pieces}6:lengthi1234eee`,
      'latin1'
    );

    mockedAxios.mockResolvedValueOnce({
      status: 302,
      headers: { location: 'http://indexer/real.torrent' },
      data: Buffer.alloc(0),
    } as any);
    mockedAxios.mockResolvedValueOnce({
      status: 200,
      headers: {},
      data: torrentBytes,
    } as any);

    const result = await downloadAndCacheTorrentFile('http://prowlarr/download');

    expect(result).not.toBeNull();
    expect(result!.buffer).toEqual(torrentBytes);
    expect(result!.hash).toMatch(/^[a-f0-9]{40}$/);
    expect(mockedAxios).toHaveBeenCalledTimes(2);
  });

  it('should return null when the final response is not a torrent file', async () => {
    mockedAxios.mockResolvedValueOnce({
      status: 200,
      headers: {},
      data: Buffer.from('<html>not a torrent</html>', 'latin1'),
    } as any);

    const result = await downloadAndCacheTorrentFile('http://prowlarr/download');

    expect(result).toBeNull();
  });

  it('should give up after too many redirects', async () => {
    for (let i = 0; i < 6; i++) {
      mockedAxios.mockResolvedValueOnce({
        status: 302,
        headers: { location: `http://hop${i}.example/t${i}.torrent` },
        data: Buffer.alloc(0),
      } as any);
    }

    const result = await downloadAndCacheTorrentFile('http://prowlarr/download');

    expect(result).toBeNull();
    expect(mockedAxios).toHaveBeenCalledTimes(5);
  });

  it('should download a .torrent from the configured Prowlarr host (private LAN IP)', async () => {
    const announce = 'udp://tracker.openbittorrent.com:80/announce';
    const pieces = '0'.repeat(40);
    const torrentBytes = Buffer.from(
      `d8:announce${announce.length}:${announce}4:infod4:name5:hello12:piece lengthi16384e6:pieces40:${pieces}6:lengthi1234eee`,
      'latin1'
    );

    mockedAxios.mockResolvedValueOnce({
      status: 200,
      headers: {},
      data: torrentBytes,
    } as any);

    const result = await downloadAndCacheTorrentFile('http://192.168.8.100:9696/3/download?link=x');

    expect(result).not.toBeNull();
    expect(result!.buffer).toEqual(torrentBytes);
  });
});
