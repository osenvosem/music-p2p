import { describe, it, expect } from 'vitest';
import { parsePendingData, parsePendingKeys, groupByXid } from '../src/replication/packet.js';

describe('parsePendingData', () => {
  it('parses insert/update/delete rows (seqid, tablename, op, xid, olddata, newdata)', () => {
    const text = [
      `1\tartist\ti\t1\t\\N\t{"id":5,"gid":"abc-123","name":"Test Band","sort_name":"Test Band","edits_pending":0}`,
      `2\trelease\tu\t1\t{"id":7,"name":"Old"}\t{"id":7,"name":"New"}`,
      `3\trelease\td\t2\t{"id":8}\t\\N`,
    ].join('\n');
    const rows = parsePendingData(text);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ xid: 1, seqid: 1, table: 'artist', op: 'i' });
    expect(rows[0].newData!.name).toBe('Test Band');
    expect(rows[0].oldData).toBeNull();
    expect(rows[1].op).toBe('u');
    expect(rows[1].oldData!.name).toBe('Old');
    expect(rows[2].op).toBe('d');
  });

  it('handles fully-qualified table names from live packets', () => {
    const rows = parsePendingData(
      `407285980\tmusicbrainz.annotation\ti\t2672970154\t\\N\t{"id":1852550,"editor":2867704}\n`
    );
    expect(rows[0]).toMatchObject({ xid: 2672970154, seqid: 407285980, table: 'musicbrainz.annotation', op: 'i' });
    expect(rows[0].newData!.id).toBe(1852550);
  });

  it('unescapes PostgreSQL COPY-text JSON fields before parsing', () => {
    // Real packet format: JSON escapes are backslash-doubled by COPY text output.
    // JSON `\n` (newline escape) -> file has `\\n`; JSON `\"` -> file has `\\"`.
    const fileField = '{"id":1,"text":"line1\\\\nline2 \\\\\\"quoted\\\\\\" end"}';
    const rows = parsePendingData(`1\tmusicbrainz.annotation\ti\t1\t\\N\t${fileField}\n`);
    expect(rows[0].newData!.text).toBe('line1\nline2 "quoted" end');
  });

  it('ignores blank lines', () => {
    expect(parsePendingData('1\ttrack\ti\t1\t\\N\t{"id":9}\n\n\n')).toHaveLength(1);
  });
});

describe('parsePendingKeys', () => {
  it('maps tablename to pk columns (TEXT[] array literal)', () => {
    const keys = parsePendingKeys('artist\t{id}\nrelease\t{id}\n');
    expect(keys.get('artist')).toEqual(['id']);
    expect(keys.get('release')).toEqual(['id']);
  });

  it('parses multi-column and quoted array elements', () => {
    const keys = parsePendingKeys('cover_art_archive.cover_art_type\t{id,type_id}\n');
    expect(keys.get('cover_art_archive.cover_art_type')).toEqual(['id', 'type_id']);
  });
});

describe('groupByXid', () => {
  it('groups rows by xid preserving seqid order', () => {
    const rows = parsePendingData([
      '4\trelease_group\tu\t2\t{"id":1}\t{"id":1,"name":"X"}',
      '1\tartist\ti\t1\t\\N\t{"id":5}',
      '2\trelease\ti\t1\t\\N\t{"id":6}',
    ].join('\n'));
    const groups = groupByXid(rows);
    expect([...groups.keys()]).toEqual([2, 1]);
    expect(groups.get(1)!.map((r) => r.seqid)).toEqual([1, 2]);
  });
});
