import { describe, it, expect } from 'vitest';
import { mimeToExt, coverArtUrl } from '../src/coverArt.js';

describe('mimeToExt', () => {
  it('maps common mime types', () => {
    expect(mimeToExt('image/jpeg')).toBe('jpg');
    expect(mimeToExt('image/png')).toBe('png');
    expect(mimeToExt('image/gif')).toBe('gif');
    expect(mimeToExt('image/webp')).toBe('webp');
    expect(mimeToExt('application/octet-stream')).toBe('jpg');
  });
});

describe('coverArtUrl', () => {
  it('builds archive.org thumbnail urls', () => {
    const gid = 'f27ec8db-af05-4f36-916e-3d57f91ecf5e';
    expect(coverArtUrl(gid, 30501372565, 'image/jpeg', '250'))
      .toBe(`https://archive.org/download/mbid-${gid}/mbid-${gid}-30501372565_thumb250.jpg`);
    expect(coverArtUrl(gid, 30501372565, 'image/png', 'full'))
      .toBe(`https://archive.org/download/mbid-${gid}/mbid-${gid}-30501372565.png`);
  });
});