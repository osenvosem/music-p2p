import dns from 'dns/promises';
import net from 'net';

function isPrivateIp(ip: string): boolean {
  let a = ip;
  const v4mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (v4mapped) a = v4mapped[1];

  if (net.isIPv4(a)) {
    const p = a.split('.').map(Number);
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] >= 224) return true;
    return false;
  }

  const lower = a.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (/^fe[89ab]/.test(lower)) return true;
  if (lower.startsWith('ff')) return true;
  return false;
}

export async function assertSafeHttpUrl(url: string): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Only http(s) URLs are allowed');
  }
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new Error('Localhost is not allowed');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private/loopback addresses are not allowed');
    return;
  }
  // Hostnames that don't resolve can't be reached, so the fetch fails on its own.
  let addresses;
  try {
    addresses = await dns.lookup(host, { all: true });
  } catch {
    return;
  }
  for (const a of addresses) {
    if (isPrivateIp(a.address)) throw new Error('Host resolves to a private address');
  }
}
