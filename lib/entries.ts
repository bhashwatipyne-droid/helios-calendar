import { employeeEmail, isNameOnlyId } from '@/lib/auth';
import { PHOTO_PREFIX, copyNo, parseKey, photoKeyOf, placeOf, type ParsedKey } from '@/lib/folders';

/** One stored calendar, as the admin table, the exports and the D1 `entries` table show it. */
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
  requested?: string; // when the form was submitted (from the stored photo); empty if not recorded
  older?: { key: string; updated: string }[]; // other stored copies of this person's calendar, newest first (admin list only)
};

export function toRow(key: string, p: ParsedKey, hasPhoto: boolean, updated: string, size: number): AdminRow {
  const place = placeOf(p.id);
  return { id: p.id, key, photoKey: hasPhoto ? photoKeyOf(key, p.id) : '', rm: p.rm, city: p.city, pincode: p.pincode, name: place?.name ?? '', address: place?.address ?? '', updated, size };
}

// Same exclusions as the Excel exports.
const TEST = new Set(['ARN-00000', 'ARN-12345', 'ARN-0000', 'ARN-1234', 'ARN-121121', 'ARN-999999', 'ARN-123456', 'ARN-666789', 'ARN-456123', 'ARN-363636', 'ARN-666666', 'ARN-000000', 'ARN-222222', 'ARN-121212', '9167488604', '9971240225']);
const SUSPECT = new Set(['EMP-abc_at_helioscapital.in', 'EMP-aaa_at_helioscapital.in', 'EMP-uhn_at_helioscapital.in']);

function ist(iso: string) {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}
function note(r: AdminRow) {
  if (copyNo(r.key)) return `Additional copy ${copyNo(r.key)}`;
  if (SUSPECT.has(r.id)) return 'Employee; looks like a test entry';
  if (isNameOnlyId(r.id)) return 'Employee; added by name, email not known';
  if (r.id.startsWith('EMP-')) return 'Employee';
  if (r.rm === 'Unmapped') return 'ARN not in BDM sheet';
  if (!r.rm) return 'Old file, not yet filed';
  if (/^ARN-0\d+/.test(r.id)) return 'Zero-padded login; matched to ARN-' + r.id.slice(4).replace(/^0+/, '');
  return '';
}

/** Test logins stay out of the live table. Staging keeps them, since test logins are all it has. */
export const isTestEntry = (id: string) => process.env.VERCEL_ENV !== 'preview' && TEST.has(id);

const UPSERT = `INSERT INTO entries (arn_employee, dealer_name, rm, city, pincode, address, last_saved_ist, photo_stored, calendar_size_kb, note, r2_key)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(r2_key) DO UPDATE SET arn_employee=excluded.arn_employee, dealer_name=excluded.dealer_name, rm=excluded.rm, city=excluded.city, pincode=excluded.pincode,
      address=excluded.address, last_saved_ist=excluded.last_saved_ist, photo_stored=excluded.photo_stored, calendar_size_kb=excluded.calendar_size_kb, note=excluded.note`;

/** Adds this calendar to the D1 `entries` table, or updates its row (one row per stored file). */
export function upsertEntry(r: AdminRow) {
  const emp = r.id.startsWith('EMP-');
  return {
    sql: UPSERT,
    params: [emp ? employeeEmail(r.id) : r.id, r.name, r.rm || (emp ? 'Employees' : ''), r.city, r.pincode, r.address, ist(r.updated), r.photoKey ? 'Yes' : 'No', Math.round(r.size / 1024), note(r), r.key],
  };
}

/**
 * One row per person. A person can have two files: an old flat one (saved before folders existed) and a filed one.
 * Keep the newest save; on a tie keep the filed one. Additional copies (see copyNo) are calendars of their own and all stay.
 */
export function oneRowPerId(rows: AdminRow[]): AdminRow[] {
  const best = new Map<string, AdminRow>();
  const who = (r: AdminRow) => `${r.id}#${copyNo(r.key)}`;
  for (const r of rows) {
    const cur = best.get(who(r));
    if (!cur) { best.set(who(r), r); continue; }
    const [a, b] = [Date.parse(r.updated), Date.parse(cur.updated)];
    if (a > b || (a === b && !!r.rm && !cur.rm)) best.set(who(r), r);
  }
  return rows.filter((r) => best.get(who(r)) === r);
}

/**
 * When each person sent the form, by id. Rebuilds rewrite calendars but never photos, so the photo's save time is the
 * submission time; a photo copied to a new RM folder keeps its old copy, so the earliest one wins.
 */
export function photoDates(photos: { key: string; lastModified: string }[]) {
  const first = new Map<string, string>();
  for (const o of photos) {
    const id = parseKey(o.key, PHOTO_PREFIX)?.id;
    const cur = id ? first.get(id) : undefined;
    if (id && (!cur || Date.parse(o.lastModified) < Date.parse(cur))) first.set(id, o.lastModified);
  }
  return first;
}
