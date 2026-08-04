import { describe, it, expect } from 'vitest';
import { parsePendingData, parsePendingKeys, groupByXid } from '../src/replication/packet.js';

describe('parsePendingData', () => {
  it('parses insert/update/delete rows', () => {
    const text = [
      `1\t1\tartist\ti\t\\N\t{"id":5,"gid":"abc-123","name":"Test Band","sort_name":"Test Band","edits_pending":0}`,
      `1\t2\trelease\tu\t{"id":7,"name":"Old"}\t{"id":7,"name":"New"}`,
      `2\t3\trelease\td\t{"id":8}\t\\N`,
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

  it('ignores blank lines', () => {
    expect(parsePendingData('1\t1\ttrack\ti\t\\N\t{"id":9}\n\n\n')).toHaveLength(1);
  });
});

describe('parsePendingKeys', () => {
  it('maps xid|table to pk columns', () => {
    const keys = parsePendingKeys('1\tartist\t["id"]\n2\trelease\t["id"]\n');
    expect(keys.get('1|artist')).toEqual(['id']);
    expect(keys.get('2|release')).toEqual(['id']);
  });
});

describe('groupByXid', () => {
  it('groups rows by xid preserving seqid order', () => {
    const rows = parsePendingData([
      '2\t4\trelease_group\tu\t{"id":1}\t{"id":1,"name":"X"}',
      '1\t1\tartist\ti\t\\N\t{"id":5}',
      '1\t2\trelease\ti\t\\N\t{"id":6}',
    ].join('\n'));
    const groups = groupByXid(rows);
    expect([...groups.keys()]).toEqual([2, 1]);
    expect(groups.get(1)!.map((r) => r.seqid)).toEqual([1, 2]);
  });
});
