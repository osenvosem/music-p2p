import { describe, it, expect } from 'vitest';
import { isSuitableAudioTitle } from '../src/services/prowlarr.js';
import { scoreTorrentForAlbum, formatScore } from '../src/services/torrent.js';

describe('Track matching', () => {
  function normalizeTrackTitle(title: string): string {
    return title
      .toLowerCase()
      .replace(/['"]/g, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/\b\d+\s*[\.\-]\s*/g, '')
      .replace(/[\-_]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function calculateMatchScore(track: string, filename: string): number {
    const normalizedFilename = normalizeTrackTitle(filename);
    if (normalizedFilename.includes(track)) return 100;
    if (track.includes(normalizedFilename)) return 90;

    const trackWords = track.split(' ');
    const fileWords = normalizedFilename.split(' ');
    let matches = 0;

    for (const word of trackWords) {
      if (word.length > 2 && fileWords.some((fw) => fw.includes(word))) {
        matches++;
      }
    }

    return trackWords.length > 0 ? (matches / trackWords.length) * 80 : 0;
  }

  it('should normalize track titles correctly', () => {
    expect(normalizeTrackTitle('01 - Song Title (Radio Edit)')).toBe('song title');
    expect(normalizeTrackTitle('03. Beautiful Day')).toBe('beautiful day');
    expect(normalizeTrackTitle("Can't Stop").toLowerCase()).toBe('cant stop');
  });

  it('should give perfect score for exact match', () => {
    const score = calculateMatchScore('hello world', '01 - Hello World');
    expect(score).toBe(100);
  });

  it('should give high score for partial match', () => {
    const score = calculateMatchScore('hello', '01 - Hello World');
    expect(score).toBe(100);
  });

  it('should give partial score for word matches', () => {
    const score = calculateMatchScore('hello world', 'Hello');
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(100);
  });

  it('should return 0 for no match', () => {
    const score = calculateMatchScore('hello', 'goodbye');
    expect(score).toBe(0);
  });
});

describe('Album torrent selection (typographic quotes)', () => {
  it('matches Kill ’Em All (fancy apostrophe) against Kill \'Em All torrents', () => {
    // Metadata returns the album title with a typographic apostrophe (U+2019);
    // torrent names use a straight quote. Before the fix, normalization only
    // stripped straight quotes, so "Kill ’Em All" kept the fancy quote and the
    // real Kill 'Em All torrents scored ~53 while an unrelated S&M concert
    // torrent scored 90 and won.
    const fancy = 'Kill \u2019Em All';
    const killEmAll = 'Metallica - 1983 - Kill \'Em All [mp3, CBR, 320kbps]';
    const sm = 'Metallica & San Francisco Symphony Orchestra .mp3@320Kbps -';

    expect(scoreTorrentForAlbum(killEmAll, 'Metallica', fancy)).toBeGreaterThan(
      scoreTorrentForAlbum(sm, 'Metallica', fancy)
    );
    expect(scoreTorrentForAlbum(killEmAll, 'Metallica', fancy)).toBe(100);
  });

  it('matches straight-quote album titles too', () => {
    const straight = "Kill 'Em All";
    const killEmAll = 'Metallica - 1983 - Kill \'Em All [mp3, CBR, 320kbps]';
    expect(scoreTorrentForAlbum(killEmAll, 'Metallica', straight)).toBe(100);
  });
});

describe('Discography file matching', () => {
  function isLive(title: string): boolean {
    return /[\s(][Ll]ive[\s)]/.test(title);
  }

  function detectScope(title: string): 'album' | 'discography' | 'single' {
    const lower = title.toLowerCase();
    if (lower.includes('discography') || lower.includes('complete') || lower.includes('box set') || lower.includes('greatest hits')) {
      return 'discography';
    }
    if (lower.includes('single') || lower.includes('ep ')) {
      return 'single';
    }
    return 'album';
  }

  it('should detect live albums', () => {
    expect(isLive('Artist - Album (Live 2023)')).toBe(true);
    expect(isLive('Artist - Live at Wembley')).toBe(true);
    expect(isLive('Artist - Studio Album')).toBe(false);
    expect(isLive('Artist - Alive')).toBe(false);
  });

  it('should detect discography scope', () => {
    expect(detectScope('Artist - Complete Discography (1990-2020)')).toBe('discography');
    expect(detectScope('Artist - Greatest Hits')).toBe('discography');
    expect(detectScope('Artist - Album Name')).toBe('album');
  });

  it('should detect single scope', () => {
    expect(detectScope('Artist - Single Name')).toBe('single');
    expect(detectScope('Artist - EP Name')).toBe('single');
    expect(detectScope('Artist - EP')).toBe('album');
  });
});

describe('Format scoring (mp3-320 preference)', () => {
  it('gives highest score to explicit 320kbps markers', () => {
    expect(formatScore('King Crimson In The Court Of The Crimson King 1969 (320k) Progressive')).toBe(2);
    expect(formatScore('King Crimson - In The Court Of The Crimson King [@320kbps]')).toBe(2);
    expect(formatScore('King Crimson- In The Court Of The Crimson King (HQmp3)')).toBe(2);
    expect(formatScore('Artist - Album MP3@320kbps')).toBe(2);
  });

  it('gives lower score to generic mp3 markers', () => {
    expect(formatScore('Artist - Album [mp3]')).toBe(1);
    expect(formatScore('Artist - Album mp3')).toBe(1);
  });

  it('gives negative score to film/documentary/soundtrack', () => {
    expect(formatScore('King Crimson - In The Court Of The Crimson King (King Crimson At 50 A Film By To')).toBe(-1);
    expect(formatScore('Artist - Album (Documentary)')).toBe(-1);
    expect(formatScore('Artist - Album Soundtrack')).toBe(-1);
  });

  it('gives lowest score to lossless/hi-res formats', () => {
    expect(formatScore('[TR24][OF] King Crimson - In The Court Of The Crimson King (Expanded')).toBe(-2);
    expect(formatScore('Artist - Album [DVDA]')).toBe(-2);
    expect(formatScore('Artist - Album (24-96 Hi-Res)')).toBe(-2);
    expect(formatScore('Artist - Album [BR][ATMOS]')).toBe(-2);
  });

  it('gives neutral score for plain titles', () => {
    expect(formatScore('Artist - Album Name')).toBe(0);
    expect(formatScore('King Crimson - In The Court Of The Crimson King')).toBe(0);
  });
});

describe('Audio suitability filter (negative-list)', () => {
  it('accepts plain titles with no format/live marker — including truncated MP3 titles', () => {
    expect(isSuitableAudioTitle('Artist - Album (2023) [320kbps]')).toBe(true);
    expect(isSuitableAudioTitle('Artist - Album MP3 320')).toBe(true);
    expect(isSuitableAudioTitle('King Crimson The Power To Believe (2003) 320Kbps   DrBN')).toBe(true);
    expect(isSuitableAudioTitle('[prog rock] (2019) King Crimson  The Power to Believe [40th Ann')).toBe(true);
    expect(isSuitableAudioTitle('Artist - Album (2023) [AAC]')).toBe(true);
    expect(isSuitableAudioTitle('Artist - Album (2023) [128kbps]')).toBe(true);
  });

  it('rejects lossless and other non-MP3-320 formats', () => {
    expect(isSuitableAudioTitle('Artist - Album (2023) [FLAC]')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album (2023) [APE]')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album (2023) [WavPack]')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album (2023) [WAV]')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album (2023) [ALAC]')).toBe(false);
    expect(isSuitableAudioTitle('King Crimson Islands (1971 Rock) [Flac 24 44]')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album (2023) [DSD]')).toBe(false);
  });

  it('rejects DVD and live recordings', () => {
    expect(isSuitableAudioTitle('[DVDA][OF] King Crimson (ProjeKct X) - The Power To Believe 40th Anniversary Series DVD')).toBe(false);
    expect(isSuitableAudioTitle('King Crimson - 1974 Penn State University (Live)')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Live at Wembley [MP3 320]')).toBe(false);
  });

  it('rejects film/documentary/soundtrack titles', () => {
    expect(isSuitableAudioTitle('King Crimson - In The Court Of The Crimson King (King Crimson At 50 A Film')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album (Documentary 2022)')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album Original Soundtrack')).toBe(false);
  });

  it('rejects hi-res lossless markers', () => {
    expect(isSuitableAudioTitle('[TR24][OF] King Crimson - In The Court Of The Crimson King')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album [BR][ATMOS]')).toBe(false);
    expect(isSuitableAudioTitle('Artist - Album (24-96 Hi-Res)')).toBe(false);
  });
});
