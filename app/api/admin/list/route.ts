import { NextResponse } from 'next/server';
import { YEAR } from '@/lib/calendar';
import { oneRowPerId, photoDates, toRow, type AdminRow } from '@/lib/entries';
import { PREFIX, PHOTO_PREFIX, parseKey, photoKeyOf, copyNo } from '@/lib/folders';
import { listAll, r2 } from '@/lib/r2';

export type { AdminRow };

export async function GET() {
  if (!r2()) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });

  const stored = await listAll(PHOTO_PREFIX);
  const photos = new Set(stored.map((o) => o.key));
  const dates = photoDates(stored);
  const all: AdminRow[] = [];
  for (const o of await listAll(PREFIX)) {
    const p = parseKey(o.key);
    if (!p) continue;
    all.push(toRow(o.key, p, photos.has(photoKeyOf(o.key, p.id)), o.lastModified, o.size));
  }
  const byId = new Map<string, AdminRow[]>();
  for (const r of all) byId.set(r.id, [...(byId.get(r.id) ?? []), r]);
  const rows = oneRowPerId(all).map((one) => {
    const r = { ...one, requested: dates.get(one.id) ?? '' };
    const older = (byId.get(r.id) ?? []).filter((x) => x.key !== r.key && copyNo(x.key) === copyNo(r.key)).sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
    return older.length ? { ...r, older: older.map((x) => ({ key: x.key, updated: x.updated })) } : r;
  });
  // Grouped by RM > city > pincode (unfiled old files last), so download batches follow the folders.
  rows.sort((a, b) => (!a.rm !== !b.rm ? (a.rm ? -1 : 1) : a.rm.localeCompare(b.rm) || a.city.localeCompare(b.city) || a.pincode.localeCompare(b.pincode) || a.id.localeCompare(b.id)));
  return NextResponse.json({ year: YEAR, rows });
}
