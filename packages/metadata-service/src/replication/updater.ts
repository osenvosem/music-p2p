import fs from 'fs';
import path from 'path';
import { getPool } from '../db.js';
import { fetchPacket } from './fetchPacket.js';
import { parsePendingData, parsePendingKeys, type PendingRow } from './packet.js';
import { applyPacket, getTableColumns } from './apply.js';

const REPLICATION_INTERVAL_MS = 60 * 60 * 1000;
const NETWORK_RETRIES = 3;
const NETWORK_BACKOFF_MS = [5000, 30000, 120000];

export interface PacketFiles {
  schemaSequence: number;
  replicationSequence: number;
  timestamp: string;
  rows: PendingRow[];
  keys: Map<string, string[]>;
}

export function readPacketFiles(dir: string): PacketFiles {
  const readInt = (name: string) => Number(fs.readFileSync(path.join(dir, name), 'utf8').trim());
  return {
    schemaSequence: readInt('SCHEMA_SEQUENCE'),
    replicationSequence: readInt('REPLICATION_SEQUENCE'),
    timestamp: fs.readFileSync(path.join(dir, 'TIMESTAMP'), 'utf8').trim(),
    rows: parsePendingData(fs.readFileSync(path.join(dir, 'pending_data'), 'utf8')),
    keys: parsePendingKeys(fs.readFileSync(path.join(dir, 'pending_keys'), 'utf8')),
  };
}

export function haltReplication(message: string): never {
  console.error(`[replication] HALT: ${message}. Fix the issue or bump current_replication_sequence deliberately, then restart.`);
  process.exit(1);
}

async function getCurrentSequence(): Promise<number> {
  const { rows } = await getPool().query(
    `SELECT current_replication_sequence FROM musicbrainz.replication_control WHERE id = 1`
  );
  if (rows.length === 0) haltReplication('replication_control row missing');
  return Number(rows[0].current_replication_sequence);
}

async function applyOnePacket(seq: number, token: string): Promise<boolean> {
  const packet = await fetchPacket(seq, token);
  if (!packet) return false; // caught up
  try {
    const files = readPacketFiles(packet.dir);

    const { rows } = await getPool().query(
      `SELECT current_schema_sequence FROM musicbrainz.replication_control WHERE id = 1`
    );
    const dbSchema = Number(rows[0].current_schema_sequence);
    if (dbSchema !== files.schemaSequence) {
      haltReplication(
        `schema sequence mismatch for packet ${seq}: db=${dbSchema} packet=${files.schemaSequence} (re-import required)`
      );
    }

    const client = await getPool().connect();
    try {
      const columns = await getTableColumns(client);
      await applyPacket(client, files.rows, files.keys, columns);
      await client.query(
        `UPDATE musicbrainz.replication_control
             SET current_replication_sequence = $1, last_replication_date = $2
           WHERE id = 1`,
        [files.replicationSequence, files.timestamp]
      );
    } finally {
      client.release();
    }
    console.log(`[replication] applied packet ${seq} -> sequence ${files.replicationSequence}`);
    return true;
  } finally {
    fs.rmSync(packet.dir, { recursive: true, force: true });
  }
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ECONNRESET' || code === 'ETIMEDOUT' || code === 'ECONNREFUSED' || code === 'EPIPE' || code === 'ENETUNREACH') return true;
  }
  return false;
}

async function tryWithBackoff(fn: () => Promise<boolean>): Promise<boolean> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      if (!isRetryableError(err) || attempt >= NETWORK_RETRIES) throw err;
      const delay = NETWORK_BACKOFF_MS[Math.min(attempt, NETWORK_BACKOFF_MS.length - 1)];
      console.warn(`[replication] transient network error (attempt ${attempt + 1}), retrying in ${delay}ms:`, (err as Error).message);
      await new Promise((r) => setTimeout(r, delay));
      attempt++;
    }
  }
}

export async function runUpdater(opts: { intervalMs?: number; token?: string; onProgress?: () => void } = {}): Promise<void> {
  const token = opts.token || process.env.MB_REPLICATION_TOKEN;
  if (!token) {
    console.warn('[replication] MB_REPLICATION_TOKEN not set — replication disabled. Service will serve cached data only.');
    return;
  }
  const intervalMs = opts.intervalMs || REPLICATION_INTERVAL_MS;

  const client = await getPool().connect();
  try {
    const acquired = await client.query(`SELECT pg_try_advisory_lock(hashtext('mb_metadata_replication'))`);
    if (!acquired.rows[0].pg_try_advisory_lock) {
      console.log('[replication] another applier holds the lock — exiting');
      return;
    }
  } finally {
    client.release();
  }

  for (;;) {
    try {
      const seq = await getCurrentSequence();
      const caughtUp = !(await tryWithBackoff(() => applyOnePacket(seq + 1, token)));
      if (caughtUp) {
        console.log(`[replication] caught up at sequence ${seq}; next check in ${Math.round(intervalMs / 60000)}m`);
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      // else: applied one packet → loop immediately to drain the backlog
    } catch (err) {
      const seq = await getCurrentSequence().catch(() => -1);
      console.error(`[replication] skipping bad sequence ${seq + 1}: ${(err as Error).message}`);
      await getPool().query(
        `UPDATE musicbrainz.replication_control SET current_replication_sequence = current_replication_sequence + 1 WHERE id = 1`
      );
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }
}
