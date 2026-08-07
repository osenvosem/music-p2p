import { describe, it, expect } from 'vitest';
import { normalizeTrackTitle as sharedNormalize, findFileIndex } from '@music-p2p/shared';
import { normalizeTrackTitle } from '../src/services/matching.js';
import { scoreTorrentForAlbum, findMatchingFileIndex } from '../src/services/torrent.js';

describe('matching exported from @music-p2p/shared', () => {
  it('exposes normalizeTrackTitle', () => {
    expect(sharedNormalize('01 - Hello World.mp3')).toBe('hello world');
  });
});

describe('findFileIndex (position + title)', () => {
  it('normalizes Unicode ellipsis in track titles to match ASCII dotted filenames', () => {
    const files = [
      { path: '01. Holy Wars...The Punishment Due (2004 Remix).mp3', size: 1, index: 11 },
      { path: '06. Lucretia (2004 Remix).mp3', size: 1, index: 0 },
    ];
    expect(findFileIndex(files, 'Holy Wars… The Punishment Due', 1)).toBe(11);
  });

  it('disambiguates multi-disc sets where track numbers repeat on every disc', () => {
    const files = [
      { path: 'CD1/01. Skin O\' My Teeth (Remastered).mp3', size: 1, index: 23 },
      { path: 'CD1/02. Symphony Of Destruction (Remastered).mp3', size: 1, index: 29 },
      { path: 'CD2/02. Holy Wars...The Punishment Due (Live).mp3', size: 1, index: 16 },
    ];
    expect(findFileIndex(files, 'Symphony of Destruction', 2)).toBe(29);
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
