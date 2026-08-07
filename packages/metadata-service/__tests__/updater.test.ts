import { describe, it, expect, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { readPacketFiles } from '../src/replication/updater.js';

const tmpDirs: string[] = [];

function makePacket(useMbdump: boolean): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-packet-'));
  tmpDirs.push(dir);
  fs.writeFileSync(path.join(dir, 'SCHEMA_SEQUENCE'), '31\n');
  fs.writeFileSync(path.join(dir, 'REPLICATION_SEQUENCE'), '187918\n');
  fs.writeFileSync(path.join(dir, 'TIMESTAMP'), '2026-08-07T12:00:00+00:00\n');
  const dataDir = useMbdump ? path.join(dir, 'mbdump') : dir;
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'pending_data'), `1\tartist\ti\t1\t\\N\t{"id":5,"name":"Test Band"}\n`);
  fs.writeFileSync(path.join(dataDir, 'pending_keys'), `artist\t{id}\n`);
  return dir;
}

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('readPacketFiles', () => {
  it('reads pending_* files from the mbdump/ subdirectory (current MusicBrainz layout)', () => {
    const dir = makePacket(true);
    const files = readPacketFiles(dir);
    expect(files.schemaSequence).toBe(31);
    expect(files.replicationSequence).toBe(187918);
    expect(files.timestamp).toBe('2026-08-07T12:00:00+00:00');
    expect(files.rows).toHaveLength(1);
    expect(files.rows[0].table).toBe('artist');
    expect(files.keys.get('artist')).toEqual(['id']);
  });

  it('falls back to reading pending_* files from the tarball root', () => {
    const dir = makePacket(false);
    const files = readPacketFiles(dir);
    expect(files.rows).toHaveLength(1);
    expect(files.keys.get('artist')).toEqual(['id']);
  });
});
