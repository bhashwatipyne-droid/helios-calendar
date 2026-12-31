import { NextResponse } from 'next/server';
import { calendarKey, copyKey, copyNo, photoKeyOf, placeOf } from '@/lib/folders';
import { employeeEmail, isEmployeeId, isNameOnlyId, normaliseEmployeeEmail } from '@/lib/auth';
import { rebuildDenied } from '@/lib/rebuild-auth';
import { listAll, presign } from '@/lib/r2';

export const dynamic = 'force-dynamic';

/**
 * Presigned PUT URLs (10 minutes) for adding NEW distributors by hand (/admin/rebuild, "Add missed entries").
 * The caller sends only ARN ids (or employee ids made from a corporate email); the server works out the RM / city / pincode folder itself from the BDM sheet, so a key can never be
 * pointed somewhere else. ARNs that are not in the sheet are refused. Same token switch as the rebuild route.
 * With `copy`, an ARN that already has a calendar gets a further one next to it instead of being overwritten.
 * Body: { ids: string[], copy?: boolean }  ->  { urls: { id, calendar: {key,url}, photo: {key,url} }[] }
 */
/** An ARN that is in the BDM sheet, or an EMP id that is exactly what a corporate email (or a name, when the email isn't known) turns into. */
const okId = (i: unknown): i is string =>
  typeof i === 'string' && (isEmployeeId(i) ? isNameOnlyId(i) || normaliseEmployeeEmail(employeeEmail(i)) === i : /^ARN-[1-9]\d{2,7}$/.test(i) && !!placeOf(i));

export async function POST(req: Request) {
  const denied = rebuildDenied(req);
  if (denied) return denied;

  const { ids, copy } = ((await req.json().catch(() => null)) ?? {}) as { ids?: string[]; copy?: boolean };
  if (!Array.isArray(ids) || ids.length > 20 || !ids.every(okId)) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  const urls = await Promise.all(
    ids.map(async (id) => {
      let ck = calendarKey(id);
      if (copy && !isEmployeeId(id)) {
        const dir = ck.slice(0, ck.lastIndexOf('/') + 1);
        const mine = (await listAll(dir)).map((o) => o.key).filter((k) => k.endsWith(`_${id}.jpg`));
        if (mine.length) ck = copyKey(id, Math.max(1, ...mine.map(copyNo)) + 1);
      }
      const pk = photoKeyOf(ck, id);
      const [cu, pu] = await Promise.all([presign('PUT', ck, 600), presign('PUT', pk, 600)]);
      return { id, calendar: { key: ck, url: cu }, photo: { key: pk, url: pu } };
    }),
  );
  return NextResponse.json({ urls });
}
