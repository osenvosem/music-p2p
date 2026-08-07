import { describe, it, expect, vi } from 'vitest';

const { FakeWebTorrent } = vi.hoisted(() => ({
  FakeWebTorrent: class FakeWebTorrent { constructor() {} },
}));

// The dynamic `import('webtorrent')` inside webtorrent-server is mocked so the
// lazy-load can be exercised deterministically without booting a real client.
vi.mock('webtorrent', () => ({ default: FakeWebTorrent }));

import { isAvailable } from '../src/services/webtorrent-server.js';

describe('isAvailable lazy-load race', () => {
  it('both concurrent callers resolve true while the first import is in flight', async () => {
    const [a, b] = await Promise.all([isAvailable(), isAvailable()]);
    expect(a).toBe(true);
    expect(b).toBe(true);
  });
});
