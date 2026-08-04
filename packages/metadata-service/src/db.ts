import pg from 'pg';

const { Pool } = pg;

let pool: pg.Pool | null = null;

export async function resetPool(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

export function getPool(): pg.Pool {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) {
      throw new Error('DATABASE_URL is not set. Run `docker compose up --build metadata` first.');
    }
    pool = new Pool({ connectionString: url, max: 10, idleTimeoutMillis: 30000 });
  }
  return pool;
}

export interface ReplicationStatus {
  schemaSequence: number;
  replicationSequence: number;
  lastReplicationDate: string | null;
  lagSeconds: number | null;
}

export async function getReplicationStatus(): Promise<ReplicationStatus> {
  const { rows } = await getPool().query(
    `SELECT current_schema_sequence, current_replication_sequence, last_replication_date
       FROM musicbrainz.replication_control WHERE id = 1`
  );
  if (rows.length === 0) {
    throw new Error('replication_control missing — database not initialized');
  }
  const r = rows[0];
  const last = r.last_replication_date ? new Date(r.last_replication_date + 'Z') : null;
  const lagSeconds = last ? Math.round((Date.now() - last.getTime()) / 1000) : null;
  return {
    schemaSequence: Number(r.current_schema_sequence),
    replicationSequence: Number(r.current_replication_sequence),
    lastReplicationDate: r.last_replication_date,
    lagSeconds,
  };
}
