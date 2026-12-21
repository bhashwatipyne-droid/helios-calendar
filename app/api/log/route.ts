import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { SESSION_COOKIE } from '@/lib/auth';
import { LOG_PREFIX } from '@/lib/folders';
import { r2 } from '@/lib/r2';

const clip = (v: unknown, n = 300) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').slice(0, n);

/** The page reports a save/creation problem here; we add the logged-in id and time and store it in R2. */
export async function POST(req: Request) {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  const c = r2();
  if (!id || !c) return new NextResponse(null, { status: 204 });
  let b: Record<string, unknown> = {};
  try {
    const text = await req.text();
    if (text.length > 4000) return NextResponse.json({ ok: false }, { status: 413 });
    b = (JSON.parse(text) ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const now = new Date();
  const entry = {
    at: now.toISOString(),
    id,
    stage: clip(b.stage, 40),
    detail: clip(b.detail),
    which: clip(b.which, 10),
    kb: typeof b.kb === 'number' ? b.kb : 0,
    reasons: Array.isArray(b.reasons) ? b.reasons.slice(0, 6).map((r) => clip(r, 120)) : [],
    online: b.online === false ? false : true,
    connection: clip(b.connection, 12),
    ua: clip(b.ua, 250),
    page: clip(b.page, 60),
  };
  const safeId = id.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 80);
  const key = `${LOG_PREFIX}${now.toISOString().slice(0, 10)}/${now.toISOString().slice(11, 19).replace(/:/g, '')}-${Math.random().toString(36).slice(2, 6)}_${safeId}.json`;
  await c.aws.fetch(`${c.base}/${key.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(entry),
  }).catch(() => {});
  return NextResponse.json({ ok: true });
}
