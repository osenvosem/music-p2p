import { describe, it, expect, vi } from 'vitest';
import { formatSpeed, countSeeders, collectStats } from '../src/utils/torrentStats';

function makeWire({ allPieces = true, bufferLen = 1, hasPieces = true } = {}): any {
  const get = (i: number) => (allPieces ? true : i !== 0);
  return {
    peerPieces: hasPieces
      ? {
          buffer: { length: bufferLen },
          setAll: vi.fn(),
          get,
        }
      : null,
  };
}

function makeTorrent(wires: any[], pieceCount = 4): any {
  return {
    wires,
    pieces: Array.from({ length: pieceCount }, () => ({})),
    bitfield: { buffer: { length: Math.ceil(pieceCount / 8) } },
  };
}

describe('formatSpeed', () => {
  it.each([
    [0, '0 B/s'],
    [512, '512 B/s'],
    [1023, '1023 B/s'],
    [1024, '1.0 KB/s'],
    [1536, '1.5 KB/s'],
    [1024 * 1024, '1.0 MB/s'],
    [5 * 1024 * 1024, '5.0 MB/s'],
    [1024 * 1024 * 1024, '1.0 GB/s'],
  ])('formats %d bytes/s as %s', (bytes, expected) => {
    expect(formatSpeed(bytes)).toBe(expected);
  });
});

describe('countSeeders', () => {
  it('returns 0 when there are no wires', () => {
    expect(countSeeders(makeTorrent([]))).toBe(0);
  });

  it('counts a peer that holds every piece', () => {
    const torrent = makeTorrent([makeWire({ allPieces: true })]);
    expect(countSeeders(torrent)).toBe(1);
  });

  it('does not count a peer missing a piece', () => {
    const torrent = makeTorrent([makeWire({ allPieces: false })]);
    expect(countSeeders(torrent)).toBe(0);
  });

  it('counts only seeders among a mixed swarm', () => {
    const torrent = makeTorrent([
      makeWire({ allPieces: true }),
      makeWire({ allPieces: false }),
      makeWire({ allPieces: true }),
    ]);
    expect(countSeeders(torrent)).toBe(2);
  });

  it('skips peers with an empty bitfield buffer', () => {
    const torrent = makeTorrent([makeWire({ bufferLen: 0 })]);
    expect(countSeeders(torrent)).toBe(0);
  });

  it('skips peers whose bitfield size does not match the torrent', () => {
    const torrent = makeTorrent([makeWire({ bufferLen: 3 })]);
    expect(countSeeders(torrent)).toBe(0);
  });

  it('skips peers without a peerPieces bitfield', () => {
    const torrent = makeTorrent([makeWire({ hasPieces: false })]);
    expect(countSeeders(torrent)).toBe(0);
  });
});

describe('collectStats', () => {
  it('returns null for a missing torrent', () => {
    expect(collectStats(null)).toBeNull();
    expect(collectStats(undefined)).toBeNull();
  });

  it('reads swarm stats off the torrent object', () => {
    const torrent = makeTorrent([
      makeWire({ allPieces: true }),
      makeWire({ allPieces: false }),
    ]);
    torrent.numPeers = 2;
    torrent.downloadSpeed = 2048;
    torrent.uploadSpeed = 1024;

    expect(collectStats(torrent)).toEqual({
      numPeers: 2,
      numSeeders: 1,
      downloadSpeed: 2048,
      uploadSpeed: 1024,
    });
  });
});
