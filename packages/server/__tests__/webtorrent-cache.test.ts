import { describe, it, expect } from 'vitest';
import { decodeCachedTorrentFile, sanitizeTorrentFile } from '../src/services/webtorrent-server';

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

describe('sanitizeTorrentFile', () => {
  async function makeTorrent(announce: string[]): Promise<string> {
    const info = { 'name': 'test', 'piece length': 16384, 'length': 1000, pieces: Buffer.alloc(20, 1) };
    const pt = (await import('parse-torrent')) as any;
    const enc = pt.toTorrentFile;
    return Buffer.from(enc({ info, announce })).toString('base64');
  }

  it('strips dead btorrent.xyz from the announce list', async () => {
    const b64 = await makeTorrent([
      'wss://tracker.openwebtorrent.com',
      'wss://tracker.btorrent.xyz',
      'wss://tracker.webtorrent.dev',
    ]);
    const out = await sanitizeTorrentFile(b64);
    expect(out).not.toBeNull();
    const { default: pt } = await import('parse-torrent');
    const parsed = await pt(Buffer.from(out as string, 'base64'));
    expect(parsed.announce).not.toContain('wss://tracker.btorrent.xyz');
    expect(parsed.announce).toContain('wss://tracker.openwebtorrent.com');
    expect(parsed.announce).toContain('wss://tracker.webtorrent.dev');
  });

  it('returns the value unchanged when no dead tracker is present', async () => {
    const b64 = await makeTorrent(['wss://tracker.openwebtorrent.com']);
    expect(await sanitizeTorrentFile(b64)).toBe(b64);
  });

  it('returns null for null input', async () => {
    expect(await sanitizeTorrentFile(null)).toBeNull();
  });
});
