import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

/**
 * Shared check for the admin routes that WRITE. They are off unless REBUILD_TOKEN is set (16+ characters), and every call
 * must send it in the x-rebuild-token header. Returns an error response, or null when the caller may go on.
 */
export function rebuildDenied(req: Request): NextResponse | null {
  const token = process.env.REBUILD_TOKEN;
  if (!token || token.length < 16) return NextResponse.json({ error: 'Rebuilding is switched off.' }, { status: 403 });
  const sent = Buffer.from(req.headers.get('x-rebuild-token') ?? '');
  const want = Buffer.from(token);
  if (sent.length !== want.length || !timingSafeEqual(sent, want)) return NextResponse.json({ error: 'Wrong token.' }, { status: 401 });
  return null;
}
