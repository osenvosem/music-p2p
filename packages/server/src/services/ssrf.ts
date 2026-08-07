import dns from 'dns/promises';
import net from 'net';

function ipv6ToIpv4IfMapped(ip: string): string | null {
  const m = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (!m) return null;
  const hi = parseInt(m[1], 16);
  const lo = parseInt(m[2], 16);
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

function isPrivateIp(ip: string): boolean {
  let a = ip.replace(/^\[|\]$/g, '');
  const mapped = ipv6ToIpv4IfMapped(a);
  if (mapped) a = mapped;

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

export async function assertSafeHttpUrl(url: string, allowedHosts?: ReadonlySet<string>): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('Only http(s) URLs are allowed');
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (allowedHosts?.has(host)) return;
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
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'EAI_NONAME') return; // unresolvable — the fetch fails too, no SSRF surface
    throw err;
  }
  for (const a of addresses) {
    if (isPrivateIp(a.address)) throw new Error('Host resolves to a private address');
  }
}
