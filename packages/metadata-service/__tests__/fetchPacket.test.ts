import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('fs', () => ({
  default: {
    mkdtempSync: vi.fn(),
    writeFileSync: vi.fn(),
    rmSync: vi.fn(),
  },
}));

vi.mock('child_process', () => ({
  execFileSync: vi.fn(),
}));

import { fetchPacket } from '../src/replication/fetchPacket.js';
import fs from 'fs';
import { execFileSync } from 'child_process';

const token = 'test-token';

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('fetchPacket', () => {
  it('returns null when the packet is 404 (caught up)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    expect(await fetchPacket(86415, token)).toBeNull();
    expect((fetch as any).mock.calls[0][0]).toBe(
      `https://metabrainz.org/api/musicbrainz/replication-86415-v2.tar.bz2?token=${token}`
    );
  });

  it('throws on non-404 errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 })));
    await expect(fetchPacket(86415, token)).rejects.toThrow(/500/);
  });

  it('downloads and extracts the tarball', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(0),
    })));
    (fs.mkdtempSync as any).mockReturnValue('/tmp/mb-repl-test');

    const res = await fetchPacket(86415, token);
    expect(res).not.toBeNull();
    expect(res!.dir).toBe('/tmp/mb-repl-test');
    expect(res!.file).toBe('/tmp/mb-repl-test/packet.tar.bz2');
    expect(fs.writeFileSync).toHaveBeenCalledWith('/tmp/mb-repl-test/packet.tar.bz2', expect.any(Buffer));
    expect(execFileSync).toHaveBeenCalledWith('tar', ['-xjf', '/tmp/mb-repl-test/packet.tar.bz2', '-C', '/tmp/mb-repl-test'], { stdio: 'ignore' });
  });
});
