import { describe, it, expect } from 'vitest';
import { normalizeTrackTitle as sharedNormalize } from '@music-p2p/shared';
import { normalizeTrackTitle } from '../src/services/matching.js';
import { scoreTorrentForAlbum, findMatchingFileIndex } from '../src/services/torrent.js';

describe('matching exported from @music-p2p/shared', () => {
  it('exposes normalizeTrackTitle', () => {
    expect(sharedNormalize('01 - Hello World.mp3')).toBe('hello world');
  });
});

describe('normalizeTrackTitle (consolidated)', () => {
  it('strips audio extensions', () => {
    expect(normalizeTrackTitle('01 - Hello World.mp3')).toBe('hello world');
    expect(normalizeTrackTitle('01 - Hello World.flac')).toBe('hello world');
  });

  it('does not chop mid-title dots', () => {
    expect(normalizeTrackTitle('The.Wall')).toBe('the.wall');
  });

  it('preserves existing quote/number handling', () => {
    expect(normalizeTrackTitle('01 - Song Title (Radio Edit)')).toBe('song title');
    expect(normalizeTrackTitle("Kill \u2019Em All")).toBe('kill em all');
  });
});

describe('scoreTorrentForAlbum still exported from torrent.js', () => {
  it('scores a matching self-titled album 100', () => {
    expect(scoreTorrentForAlbum('Metallica - Metallica (1991) [MP3 320]', 'Metallica', 'Metallica')).toBe(100);
  });
});
