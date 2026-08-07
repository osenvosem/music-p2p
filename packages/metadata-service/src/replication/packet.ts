export interface PendingRow {
  xid: number;
  seqid: number;
  table: string;
  op: 'i' | 'u' | 'd';
  oldData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
}

function copyUnescape(value: string): string | null {
  if (value === '\\N') return null;
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '\\' && i + 1 < value.length) {
      const next = value[i + 1];
      if (next === 'N') return null;
      switch (next) {
        case '\\': out += '\\'; break;
        case 't': out += '\t'; break;
        case 'n': out += '\n'; break;
        case 'r': out += '\r'; break;
        case 'b': out += '\b'; break;
        case 'f': out += '\f'; break;
        case 'v': out += '\v'; break;
        default: out += next;
      }
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

function parseJsonField(value: string | undefined): Record<string, unknown> | null {
  if (!value) return null;
  const unescaped = copyUnescape(value);
  if (unescaped === null) return null;
  return JSON.parse(unescaped) as Record<string, unknown>;
}

export function parsePendingData(text: string): PendingRow[] {
  const rows: PendingRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    // Real dbmirror2.pending_data dump order (COPY text format):
    // seqid, tablename, op, xid, olddata, newdata, oldctid, trgdepth
    const [seqid, tablename, op, xid, olddata, newdata] = line.split('\t');
    rows.push({
      xid: Number(xid),
      seqid: Number(seqid),
      table: tablename,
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
    // Real dbmirror2.pending_keys dump order: tablename, keys (TEXT[] array literal)
    const [tablename, keys] = line.split('\t');
    map.set(tablename, parsePgArray(keys));
  }
  return map;
}

function parsePgArray(value: string | undefined): string[] {
  if (!value || value === '{}') return [];
  const inner = value.startsWith('{') && value.endsWith('}') ? value.slice(1, -1) : value;
  const items: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (quoted) {
      if (c === '\\' && i + 1 < inner.length) {
        current += inner[i + 1];
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        current += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ',') {
      items.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  if (current !== '') items.push(current);
  return items;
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
