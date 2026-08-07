import type { PendingRow } from './packet.js';
import { groupByXid } from './packet.js';
import { createChild } from '../logger.js';

const log = createChild('replication');

export async function getTableColumns(
  client: { query(sql: string): Promise<{ rows: { table_schema: string; table_name: string; column_name: string }[] }> }
): Promise<Map<string, Set<string>>> {
  const { rows } = await client.query(
    `SELECT table_schema, table_name, column_name
       FROM information_schema.columns
      WHERE table_schema IN ('musicbrainz', 'cover_art_archive')`
  );
  const map = new Map<string, Set<string>>();
  for (const r of rows) {
    const key = `${r.table_schema}.${r.table_name}`;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key)!.add(r.column_name);
  }
  return map;
}

function ident(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

function pick(data: Record<string, unknown> | null, allowed: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!data) return out;
  for (const [k, v] of Object.entries(data)) {
    if (allowed.has(k)) out[k] = v;
  }
  return out;
}

export async function applyPacket(
  client: { query(sql: string, params?: unknown[]): Promise<unknown> },
  rows: PendingRow[],
  keys: Map<string, string[]>,
  columns: Map<string, Set<string>>
): Promise<void> {
  await client.query('SET CONSTRAINTS ALL DEFERRED');
  const groups = groupByXid(rows);
  for (const [, group] of groups) {
    await client.query('BEGIN');
    try {
      for (const row of group) {
        const table = row.table.includes('.') ? row.table : `musicbrainz.${row.table}`;
        const allowed = columns.get(table);
        if (!allowed) {
          log.warn({ table: row.table }, 'skipping unknown table');
          continue;
        }
        const pks = keys.get(table) || keys.get(row.table) || [];
        const [schema, tableName] = table.split('.');
        const quotedTable = `${ident(schema)}.${ident(tableName)}`;

        log.debug({ xid: row.xid, table: row.table, op: row.op }, 'applying row');
        if (row.op === 'i') {
          const data = pick(row.newData, allowed);
          const cols = Object.keys(data);
          if (cols.length === 0) continue;
          const values = cols.map((c) => data[c]);
          // MusicBrainz mirrors deliberately do NOT have the deferrable unique
          // constraints (medium_uniq, release_label_uniq,
          // track_uniq_medium_position) — MB's InitDb.pl skips
          // CreateConstraints.sql for RT_MIRROR and uses non-unique mirror
          // indexes instead. Boundary packets (right after a fulldump) can
          // legitimately re-insert or re-point rows that already exist, so
          // bare ON CONFLICT DO NOTHING matches upstream ProcessReplicationChanges
          // --ignore-conflicts: it swallows conflicts on any unique index
          // (PK, gid, url, etc.) instead of failing the packet.
          await client.query(
            `INSERT INTO ${quotedTable} (${cols.map(ident).join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) ON CONFLICT DO NOTHING`,
            values
          );
        } else if (row.op === 'u') {
          const data = pick(row.newData, allowed);
          const setCols = Object.keys(data).filter((c) => !pks.includes(c));
          if (setCols.length === 0) continue;
          const setSql = setCols.map((c, i) => `${ident(c)} = $${i + 1}`).join(', ');
          const params: unknown[] = setCols.map((c) => data[c]);
          const whereSql = pks.map((c, i) => `${ident(c)} = $${setCols.length + i + 1}`).join(' AND ');
          params.push(...pks.map((c) => (row.oldData ? row.oldData[c] : null)));
          await client.query(`UPDATE ${quotedTable} SET ${setSql} WHERE ${whereSql}`, params);
        } else if (row.op === 'd') {
          const whereSql = pks.map((c, i) => `${ident(c)} = $${i + 1}`).join(' AND ');
          const params = pks.map((c) => (row.oldData ? row.oldData[c] : null));
          await client.query(`DELETE FROM ${quotedTable} WHERE ${whereSql}`, params);
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
  await client.query('SET CONSTRAINTS ALL IMMEDIATE');
}
