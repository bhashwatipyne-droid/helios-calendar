import { NextResponse } from 'next/server';
import { SESSION_COOKIE, normaliseArn, normaliseEmployeeEmail, type LoginKind } from '@/lib/auth';
import { CLOSED_MESSAGE, employeeLoginClosed, mfdLoginClosed } from '@/lib/hours';

async function verifyRecaptcha(token: string | undefined, ip: string | null): Promise<boolean> {
  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) return true; // reCAPTCHA not configured (local/dev) — skip
  if (!token) return false;
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);
  try {
    const res = await fetch('https://www.google.com/recaptcha/api/siteverify', { method: 'POST', body });
    const data = (await res.json()) as { success?: boolean };
    return !!data.success;
  } catch {
    return false;
  }
}

export async function POST(req: Request) {
  let payload: { id?: string; captcha?: string; kind?: LoginKind } = {};
  try {
    payload = (await req.json()) ?? {};
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const employee = payload.kind === 'employee';
  if (employee ? employeeLoginClosed() : mfdLoginClosed()) return NextResponse.json({ error: CLOSED_MESSAGE, closed: true }, { status: 403 });
  const typed = typeof payload.id === 'string' ? payload.id : '';
  const id = employee ? normaliseEmployeeEmail(typed) : normaliseArn(typed);
  if (!id) {
    return NextResponse.json(
      { error: employee ? 'Enter your Helios corporate email address.' : 'Enter a valid ARN number (4 to 6 digits).' },
      { status: 400 },
    );
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null;
  if (!(await verifyRecaptcha(payload.captcha, ip))) {
    return NextResponse.json({ error: 'Please complete the "I\'m not a robot" check.' }, { status: 400 });
  }

  // TODO: check `id` against Helios's distributor list before letting them in.

  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24, // 1 day
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(SESSION_COOKIE);
  return res;
}
