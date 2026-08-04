export interface PendingRow {
  xid: number;
  seqid: number;
  table: string;
  op: 'i' | 'u' | 'd';
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
}

function parseJsonField(value: string | undefined): Record<string, unknown> | null {
  if (!value || value === '\\N') return null;
  return JSON.parse(value) as Record<string, unknown>;
}

export function parsePendingData(text: string): PendingRow[] {
  const rows: PendingRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const [xid, seqid, table, op, olddata, newdata] = line.split('\t');
    rows.push({
      xid: Number(xid),
      seqid: Number(seqid),
      table,
      op: op as PendingRow['op'],
      oldData: parseJsonField(olddata),
      newData: parseJsonField(newdata),
    });
  }
  return rows;
}

export function parsePendingKeys(text: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const [xid, table, key] = line.split('\t');
    map.set(`${xid}|${table}`, JSON.parse(key) as string[]);
  }
  return map;
}

export function groupByXid(rows: PendingRow[]): Map<number, PendingRow[]> {
  const groups = new Map<number, PendingRow[]>();
  for (const row of rows) {
    if (!groups.has(row.xid)) groups.set(row.xid, []);
    groups.get(row.xid)!.push(row);
  }
  for (const list of groups.values()) list.sort((a, b) => a.seqid - b.seqid);
  return groups;
}
