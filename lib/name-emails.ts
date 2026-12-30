import { nameOnlyId, normaliseEmployeeEmail } from '@/lib/auth';
import { calendarKey, photoKey, remapBackupKeyOf } from '@/lib/folders';
import { r2 } from '@/lib/r2';

/** EMPLOYEE_EMAILS = "ashutosh m=ashutosh_m@helioscapital.in, ..." : employees added by name whose email is now known. */
export function namedEmails(raw = process.env.EMPLOYEE_EMAILS ?? ''): { from: string; to: string }[] {
  return raw.split(',').flatMap((pair) => {
    const [name, email] = pair.split('=');
    const from = nameOnlyId(name ?? '');
    const to = normaliseEmployeeEmail(email ?? '');
    return from && to ? [{ from, to }] : [];
  });
}

/**
 * Files each name-only calendar and photo under the email's key, and returns the calendar keys that no longer exist.
 * Skips people already moved, and never overwrites a calendar saved under the email. The old calendar is backed up
 * first; nothing is removed until every copy has succeeded.
 */
export async function moveNamedEntries(pairs = namedEmails()): Promise<string[]> {
  const c = r2();
  if (!c || !pairs.length) return [];
  const bucket = new URL(c.base).pathname;
  const enc = (k: string) => k.split('/').map(encodeURIComponent).join('/');
  const at = (k: string) => `${c.base}/${enc(k)}`;
  const exists = async (k: string) => {
    const r = await c.aws.fetch(at(k), { method: 'HEAD' });
    if (r.status === 404) return false;
    if (!r.ok) throw new Error(`HEAD ${r.status}`);
    return true;
  };
  const copy = async (from: string, to: string) => {
    const r = await c.aws.fetch(at(to), { method: 'PUT', headers: { 'x-amz-copy-source': `${bucket}/${enc(from)}` } });
    if (!r.ok || !/<CopyObjectResult/.test(await r.text())) throw new Error(`copy HTTP ${r.status}`);
  };
  const remove = async (k: string) => {
    const r = await c.aws.fetch(at(k), { method: 'DELETE' });
    if (!r.ok) throw new Error(`delete HTTP ${r.status}`);
  };
  const gone: string[] = [];
  for (const { from, to } of pairs) {
    const old = calendarKey(from);
    if (!(await exists(old)) || (await exists(calendarKey(to)))) continue;
    const hasPhoto = await exists(photoKey(from));
    await copy(old, remapBackupKeyOf(old));
    if (hasPhoto) await copy(photoKey(from), photoKey(to)); // photo first: a calendar never sits there without its photo
    await copy(old, calendarKey(to));
    await remove(old);
    if (hasPhoto) await remove(photoKey(from));
    gone.push(old);
  }
  return gone;
}
