import { describe, it, expect } from 'vitest';
import { TCP_TRACKERS, WEBRTC_TRACKERS, ensureTrackers, addWebRTCTrackers } from '../src/services/trackers.js';

describe('tracker lists', () => {
  it('does not contain known-dead trackers', () => {
    const all = [...TCP_TRACKERS, ...WEBRTC_TRACKERS].join(' ').toLowerCase();
    expect(all).not.toContain('leechers-paradise');
    expect(all).not.toContain('coppersurfer');
    expect(all).not.toContain('demonii');
  });

  it('includes the healthy open webtorrent trackers (btorrent.xyz removed: dead)', () => {
    for (const tracker of ['tracker.openwebtorrent.com', 'tracker.webtorrent.dev']) {
      expect(WEBRTC_TRACKERS.some((t) => t.includes(tracker))).toBe(true);
    }
    // btorrent.xyz is dead (Cloudflare 525/301) and was removed to stop
    // console error spam.
    expect(WEBRTC_TRACKERS.some((t) => t.includes('btorrent.xyz'))).toBe(false);
  });

  it('includes working TCP/UDP trackers', () => {
    expect(TCP_TRACKERS.some((t) => t.includes('opentrackr'))).toBe(true);
    expect(TCP_TRACKERS.some((t) => t.includes('openbittorrent'))).toBe(true);
  });

  it('ensureTrackers appends all trackers to a magnet URI', () => {
    const out = ensureTrackers('magnet:?xt=urn:btih:abc');
    expect(out).toContain('tracker.openwebtorrent.com');
    expect(out).toContain('opentrackr');
    expect(out).not.toContain('leechers-paradise');
    expect((out.match(/&tr=/g) || []).length).toBe(TCP_TRACKERS.length + WEBRTC_TRACKERS.length);
  });

  it('addWebRTCTrackers only adds wss trackers', () => {
    const out = addWebRTCTrackers('magnet:?xt=urn:btih:abc');
    expect(out).toContain('tracker.openwebtorrent.com');
    expect(out).not.toContain('udp%3A');
  });
});
