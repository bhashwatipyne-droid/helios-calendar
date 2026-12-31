import { YEAR } from '@/lib/calendar';
import { isEmployeeId } from '@/lib/auth';
import map from '@/lib/data/arn-folders.json';

/** [dealer name, RM, city, pincode, address] per ARN id (built from the BDM sheet by scripts/build-arn-folders.py). */
const ARNS = map as unknown as Record<string, [string, string, string, string, string?]>;

export const PREFIX = `calendars/${YEAR}/`;
/** The cropped photo each distributor placed in their calendar (same folders and file name, different root). */
/** Problem reports from the page (save failures etc.), written by /api/log. */
export const LOG_PREFIX = `logs/${YEAR}/`;
export const PHOTO_PREFIX = `photos/${YEAR}/`;
/** Copies of calendars as they were before being rebuilt on a new design (written only by /admin/rebuild). */
export const BACKUP_PREFIX = `calendars-old-design/${YEAR}/`;
export const backupKeyOf = (key: string) => BACKUP_PREFIX + key.slice(PREFIX.length);
/** Copies of calendars as they were on the 24 Dec front, before /api/admin/new-front moved them to the 29 Dec one. */
export const frontBackupKeyOf = (key: string) => `calendars-front-24dec/${YEAR}/${key.slice(PREFIX.length)}`;
export const isBackupKey = (key: string) => key.startsWith(BACKUP_PREFIX) && key.endsWith('.jpg') && key.length < 320 && !key.includes('..') && /^[A-Za-z0-9 ._+/-]+$/.test(key) && !key.includes('//');

/** Where a calendar goes when it is moved out of an old RM folder (written only by /api/admin/remap). */
export const remapBackupKeyOf = (key: string) => `calendars-old-mapping/${YEAR}/${key.slice(PREFIX.length)}`;

/** Safe single path segment: letters, digits, space . _ - only; everything else becomes "-". */
export function seg(s: string, max = 60): string {
  const v = s.replace(/[^A-Za-z0-9 ._-]+/g, '-').replace(/\s+/g, ' ').replace(/-{2,}/g, '-').replace(/^[ .-]+|[ .-]+$/g, '').slice(0, max).trim();
  return v || 'Unknown';
}

export type Place = { rm: string; city: string; pincode: string; name: string; address: string };

/** Where this id's calendar is filed. Unknown ARNs go to "Unmapped", employees to "Employees". */
export function placeOf(id: string): Place | null {
  if (isEmployeeId(id)) return { rm: 'Employees', city: '', pincode: '', name: '', address: '' };
  // People sometimes pad a short ARN with zeros (003914 for 3914); the sheet has no leading zeros.
  const hit = ARNS[id] ?? ARNS[`ARN-${id.slice(4).replace(/^0+/, '')}`];
  if (!hit) return null;
  const [name, rm, city, pincode, address = ''] = hit;
  return { name, rm, city, pincode, address };
}

/**
 * Storage key for a calendar:
 *   calendars/2027/<RM>/<City>/<Pincode>/<Dealer name>_<ARN>.jpg
 * One fixed key per id, so a re-download overwrites. Employees and ARNs missing from the sheet get a flat folder.
 */
export function calendarKey(id: string, prefix: string = PREFIX): string {
  const p = placeOf(id);
  if (!p) return `${prefix}Unmapped/${id}.jpg`;
  if (isEmployeeId(id)) return `${prefix}Employees/${id}.jpg`;
  return `${prefix}${seg(p.rm)}/${seg(p.city)}/${seg(p.pincode, 10)}/${seg(p.name)}_${id}.jpg`;
}

/** Key of the distributor's placed photo: same path as the calendar, under photos/<year>/. */
export const photoKey = (id: string) => calendarKey(id, PHOTO_PREFIX);

/** A second, third... calendar for the same ARN sits next to the first as "<Dealer> - copy N_<ARN>.jpg". 0 = the first one. */
export const copyNo = (key: string) => Number(key.match(/ - copy (\d+)_[^/]+\.jpg$/)?.[1] ?? 0);
export const copyKey = (id: string, n: number) => calendarKey(id).replace(`_${id}.jpg`, ` - copy ${n}_${id}.jpg`);
/** The photo that belongs to one stored calendar: each copy has its own, at the same path under photos/. */
export const photoKeyOf = (key: string, id: string) => (copyNo(key) ? PHOTO_PREFIX + key.slice(PREFIX.length) : photoKey(id));

/** Old flat key used before folders existed (still read, never written). */
export const legacyKey = (id: string) => `${PREFIX}${id}.jpg`;

/** Keys the admin may ask to download: under this year's prefix, plain safe segments, .jpg only. */
export function isAllowedKey(key: string): boolean {
  return (key.startsWith(PREFIX) || key.startsWith(PHOTO_PREFIX)) && key.endsWith('.jpg') && key.length < 300 && !key.includes('..') && /^[A-Za-z0-9 ._+/-]+$/.test(key) && !key.includes('//');
}

export type ParsedKey = { rm: string; city: string; pincode: string; file: string; id: string; legacy: boolean };

/** Splits a stored key into its folders and the ARN/employee id (from the end of the file name). */
export function parseKey(key: string, prefix: string = PREFIX): ParsedKey | null {
  if (!key.startsWith(prefix) || !key.endsWith('.jpg')) return null;
  const parts = key.slice(prefix.length).split('/');
  const file = parts[parts.length - 1];
  const stem = file.slice(0, -4);
  const id = stem.match(/(ARN-\d{3,8}|EMP-[a-z0-9._+-]+_at_[a-z0-9.-]+|[6-9]\d{9})$/)?.[1];
  if (!id) return null;
  if (parts.length === 1) return { rm: '', city: '', pincode: '', file, id, legacy: true };
  const [rm, city = '', pincode = ''] = parts.slice(0, -1); // Unmapped/ and Employees/ have no city or pincode folder
  return { rm, city, pincode, file, id, legacy: false };
}
