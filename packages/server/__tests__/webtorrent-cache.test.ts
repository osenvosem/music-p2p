import { describe, it, expect } from 'vitest';
import { decodeCachedTorrentFile } from '../src/services/webtorrent-server';

describe('decodeCachedTorrentFile', () => {
  it('returns null for legacy Uint8Array.toString() garbage', () => {
    const garbage = '100,56,58,97,110,110,111,117,110,99,101,51,50,58,119,115,115';
    expect(decodeCachedTorrentFile(garbage)).toBeNull();
  });

  it('returns null for empty or null values', () => {
    expect(decodeCachedTorrentFile(null)).toBeNull();
    expect(decodeCachedTorrentFile('')).toBeNull();
  });

  it('returns null for non-base64 text', () => {
    expect(decodeCachedTorrentFile('this is not a torrent')).toBeNull();
  });

  it('decodes a real base64 .torrent buffer', () => {
    const bencoded = Buffer.from([0x64, 0x38, 0x3a, 0x61, 0x6e, 0x6e, 0x6f, 0x75, 0x6e, 0x63, 0x65]);
    expect(decodeCachedTorrentFile(bencoded.toString('base64'))).toEqual(bencoded);
  });
});
