import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const BASE = 'https://metabrainz.org/api/musicbrainz';

export async function fetchPacket(
  seq: number,
  token: string
): Promise<{ file: string; dir: string } | null> {
  const url = `${BASE}/replication-${seq}-v2.tar.bz2?token=${encodeURIComponent(token)}`;
  const res = await fetch(url);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`replication fetch failed: HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-repl-'));
  const file = path.join(dir, 'packet.tar.bz2');
  fs.writeFileSync(file, buf);
  execFileSync('tar', ['-xjf', file, '-C', dir], { stdio: 'ignore' });
  return { file, dir };
}
