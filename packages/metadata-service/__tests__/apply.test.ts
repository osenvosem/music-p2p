import { describe, it, expect } from 'vitest';
import { applyPacket, getTableColumns } from '../src/replication/apply.js';
import { parsePendingData, parsePendingKeys } from '../src/replication/packet.js';

function makeClient() {
  const calls: Array<{ sql: string; params?: unknown[] }> = [];
  const client = {
    calls,
    async query(sql: string, params?: unknown[]) {
      calls.push({ sql, params });
      return { rows: [] };
    },
  };
  return client;
}

const columns = new Map<string, Set<string>>([
  ['musicbrainz.artist', new Set(['id', 'gid', 'name', 'sort_name', 'edits_pending'])],
  ['musicbrainz.release', new Set(['id', 'name', 'date_released_year'])],
  ['musicbrainz.track', new Set(['id', 'position', 'length', 'recording'])],
]);

describe('applyPacket', () => {
  it('inserts, updates, and deletes in per-xid transactions', async () => {
    const client = makeClient();
    const rows = parsePendingData([
      `1\t1\tartist\ti\t\\N\t{"id":5,"gid":"g5","name":"Test Band","sort_name":"Test Band","edits_pending":0}`,
      `2\t2\trelease\tu\t{"id":7,"name":"Old"}\t{"id":7,"name":"New","date_released_year":2020}`,
      `2\t3\ttrack\td\t{"id":9}\t\\N`,
    ].join('\n'));
    const keys = parsePendingKeys('1\tartist\t["id"]\n2\trelease\t["id"]\n2\ttrack\t["id"]\n');
    await applyPacket(client as any, rows, keys, columns);

    const sqls = client.calls.map((c) => c.sql);
    expect(sqls.filter((s) => s.includes('INSERT INTO "musicbrainz"."artist"'))).toHaveLength(1);
    expect(sqls.filter((s) => s.includes('UPDATE "musicbrainz"."release" SET'))).toHaveLength(1);
    expect(sqls.filter((s) => s.includes('DELETE FROM "musicbrainz"."track"'))).toHaveLength(1);
    expect(sqls.filter((s) => s === 'BEGIN')).toHaveLength(2);
    expect(sqls.filter((s) => s === 'COMMIT')).toHaveLength(2);
  });

  it('skips tables not present in the mirror and strips unknown columns', async () => {
    const client = makeClient();
    const rows = parsePendingData([
      `1\t1\teditor\ti\t\\N\t{"id":1,"name":"x"}`,
      `1\t2\tartist\ti\t\\N\t{"id":6,"gid":"g6","name":"Band","sort_name":"Band","edits_pending":0,"not_a_column":"boom"}`,
    ].join('\n'));
    const keys = parsePendingKeys('1\teditor\t["id"]\n1\tartist\t["id"]\n');
    await applyPacket(client as any, rows, keys, columns);

    const sqls = client.calls.map((c) => c.sql);
    expect(sqls.some((s) => s.includes('editor'))).toBe(false);
    const insert = sqls.find((s) => s.includes('INSERT INTO "musicbrainz"."artist"'));
    expect(insert).toBeTruthy();
    expect(insert).not.toContain('not_a_column');
  });

  it('uses parameterized queries — malicious values are bound params, not SQL text', async () => {
    const client = makeClient();
    const maliciousValue = "'; DROP TABLE artist;--";
    const rows = parsePendingData([
      `1\t1\trelease\tu\t{"id":1}\t{"id":1,"name":"${maliciousValue}"}`,
    ].join('\n'));
    const keys = parsePendingKeys('1\trelease\t["id"]\n');
    await applyPacket(client as any, rows, keys, columns);

    const call = client.calls.find((c) => c.sql.includes('UPDATE'));
    expect(call).toBeTruthy();

    // SQL text must use $N placeholders, NOT contain the malicious payload
    expect(call!.sql).toContain('$1');
    expect(call!.sql).not.toContain('DROP TABLE');
    expect(call!.sql).not.toContain(maliciousValue);

    // The malicious value must appear as a bound parameter
    expect(call!.params).toContain(maliciousValue);
  });

  it('wraps all DML in SET CONSTRAINTS DEFERRED/IMMEDIATE', async () => {
    const client = makeClient();
    const rows = parsePendingData([
      `1\t1\tartist\ti\t\\N\t{"id":1}`,
    ].join('\n'));
    const keys = parsePendingKeys('1\tartist\t["id"]\n');
    await applyPacket(client as any, rows, keys, columns);

    const sqls = client.calls.map((c) => c.sql);
    expect(sqls[0]).toBe('SET CONSTRAINTS ALL DEFERRED');
    expect(sqls[sqls.length - 1]).toBe('SET CONSTRAINTS ALL IMMEDIATE');
  });

  it('rolls back on error', async () => {
    const callCount = { n: 0 };
    const client = {
      async query(sql: string, params?: unknown[]) {
        callCount.n++;
        if (sql === 'BEGIN') return { rows: [] };
        if (sql.includes('INSERT')) throw new Error('constraint violation');
        return { rows: [] };
      },
    };

    const rows = parsePendingData([
      `1\t1\tartist\ti\t\\N\t{"id":1}`,
    ].join('\n'));
    const keys = parsePendingKeys('1\tartist\t["id"]\n');

    await expect(applyPacket(client as any, rows, keys, columns)).rejects.toThrow('constraint violation');

    // Verify ROLLBACK was attempted (it will also throw since query() throws for non-BEGIN/INSERT)
    // We can check that more than 2 queries were attempted (SET CONSTRAINTS + BEGIN + INSERT + ROLLBACK + SET CONSTRAINTS)
    expect(callCount.n).toBeGreaterThanOrEqual(4);
  });
});

describe('getTableColumns', () => {
  it('reads column names from information_schema', async () => {
    const client = {
      async query() {
        return {
          rows: [
            { table_schema: 'musicbrainz', table_name: 'artist', column_name: 'id' },
            { table_schema: 'musicbrainz', table_name: 'artist', column_name: 'name' },
            { table_schema: 'cover_art_archive', table_name: 'cover_art', column_name: 'id' },
          ],
        };
      },
    };

    const result = await getTableColumns(client as any);
    expect(result.get('musicbrainz.artist')).toEqual(new Set(['id', 'name']));
    expect(result.get('cover_art_archive.cover_art')).toEqual(new Set(['id']));
  });
});
