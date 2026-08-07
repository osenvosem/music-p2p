import { describe, it, expect, vi, afterEach } from 'vitest';
import dns from 'dns/promises';

vi.mock('dns/promises', async (importOriginal) => {
  const mod = await importOriginal<typeof import('dns/promises')>();
  const lookup = vi.fn();
  return { ...mod, lookup, default: { ...mod, lookup } };
});

const { assertSafeHttpUrl } = await import('../src/services/ssrf.js');
const lookup = dns.lookup as unknown as ReturnType<typeof vi.fn>;

describe('assertSafeHttpUrl', () => {
  afterEach(() => { vi.clearAllMocks(); });

  it('rejects non-http schemes', async () => {
    await expect(assertSafeHttpUrl('ftp://example.com/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('file:///etc/passwd')).rejects.toThrow();
  });

  it('rejects localhost and loopback', async () => {
    await expect(assertSafeHttpUrl('http://localhost/foo')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://127.0.0.1/foo')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://[::1]/foo')).rejects.toThrow();
  });

  it('rejects bracketed private IPv6 ranges', async () => {
    await expect(assertSafeHttpUrl('http://[fd00::1]/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://[fe80::1]/x')).rejects.toThrow();
  });

  it('rejects IPv4-mapped IPv6 loopback', async () => {
    await expect(assertSafeHttpUrl('http://[::ffff:7f00:1]/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://[::ffff:10.0.0.1]/x')).rejects.toThrow();
  });

  it('rejects private and link-local ranges', async () => {
    await expect(assertSafeHttpUrl('http://10.0.0.1/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://172.16.0.1/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://192.168.1.1/x')).rejects.toThrow();
    await expect(assertSafeHttpUrl('http://169.254.169.254/x')).rejects.toThrow();
  });

  it('rejects hostnames that resolve to a private address', async () => {
    lookup.mockResolvedValue([{ address: '10.1.2.3', family: 4 }]);
    await expect(assertSafeHttpUrl('http://evil.example.com/x')).rejects.toThrow();
  });

  it('allows unresolvable hosts', async () => {
    lookup.mockRejectedValue(Object.assign(new Error('not found'), { code: 'ENOTFOUND' }));
    await expect(assertSafeHttpUrl('http://nonexistent.example.com/x')).resolves.toBeUndefined();
  });

  it('fails closed on transient DNS errors', async () => {
    lookup.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }));
    await expect(assertSafeHttpUrl('http://flaky.example.com/x')).rejects.toThrow();
  });

  it('allows public hosts', async () => {
    lookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    await expect(assertSafeHttpUrl('http://public.example.com/x')).resolves.toBeUndefined();
    await expect(assertSafeHttpUrl('http://93.184.216.34/x')).resolves.toBeUndefined();
  });

  it('allows a host explicitly allowlisted even when it is private', async () => {
    const allowed = new Set(['192.168.8.100']);
    await expect(assertSafeHttpUrl('http://192.168.8.100:9696/3/download?x=1', allowed)).resolves.toBeUndefined();
  });

  it('still blocks private hosts that are not allowlisted', async () => {
    const allowed = new Set(['192.168.8.100']);
    await expect(assertSafeHttpUrl('http://10.0.0.5/x', allowed)).rejects.toThrow();
  });
});
