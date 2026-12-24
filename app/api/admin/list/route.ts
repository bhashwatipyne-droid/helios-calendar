import { NextResponse } from 'next/server';
import { YEAR } from '@/lib/calendar';
import { oneRowPerId, toRow, type AdminRow } from '@/lib/entries';
import { PREFIX, PHOTO_PREFIX, parseKey, photoKey } from '@/lib/folders';
import { listAll, r2 } from '@/lib/r2';

export type { AdminRow };

export async function GET() {
  if (!r2()) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });

  const photos = new Set((await listAll(PHOTO_PREFIX)).map((o) => o.key));
  const all: AdminRow[] = [];
  for (const o of await listAll(PREFIX)) {
    const p = parseKey(o.key);
    if (!p) continue;
    all.push(toRow(o.key, p, photos.has(photoKey(p.id)), o.lastModified, o.size));
  }
  const rows = oneRowPerId(all);
  // Grouped by RM > city > pincode (unfiled old files last), so download batches follow the folders.
  rows.sort((a, b) => (!a.rm !== !b.rm ? (a.rm ? -1 : 1) : a.rm.localeCompare(b.rm) || a.city.localeCompare(b.city) || a.pincode.localeCompare(b.pincode) || a.id.localeCompare(b.id)));
  return NextResponse.json({ year: YEAR, rows });
}
