import { NextResponse } from 'next/server';
import { YEAR } from '@/lib/calendar';
import { PREFIX, PHOTO_PREFIX, parseKey, photoKey, placeOf } from '@/lib/folders';
import { listAll, r2 } from '@/lib/r2';

export type AdminRow = {
  id: string;
  key: string;
  photoKey: string; // '' when this distributor's placed photo isn't stored
  rm: string; // '' for old flat files that haven't been filed yet
  city: string;
  pincode: string;
  name: string;
  address: string;
  updated: string;
  size: number;
};

export async function GET() {
  if (!r2()) return NextResponse.json({ error: 'Storage not configured.' }, { status: 503 });

  const photos = new Set((await listAll(PHOTO_PREFIX)).map((o) => o.key));
  const rows: AdminRow[] = [];
  for (const o of await listAll(PREFIX)) {
    const p = parseKey(o.key);
    if (!p) continue;
    rows.push({
      id: p.id,
      key: o.key,
      photoKey: photos.has(photoKey(p.id)) ? photoKey(p.id) : '',
      rm: p.rm,
      city: p.city,
      pincode: p.pincode,
      name: placeOf(p.id)?.name ?? '',
      address: placeOf(p.id)?.address ?? '',
      updated: o.lastModified,
      size: o.size,
    });
  }
  // Grouped by RM > city > pincode (unfiled old files last), so download batches follow the folders.
  rows.sort((a, b) => (!a.rm !== !b.rm ? (a.rm ? -1 : 1) : a.rm.localeCompare(b.rm) || a.city.localeCompare(b.city) || a.pincode.localeCompare(b.pincode) || a.id.localeCompare(b.id)));
  return NextResponse.json({ year: YEAR, rows });
}
