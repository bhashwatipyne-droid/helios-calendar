import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/auth';
import { sessionClosedFor } from '@/lib/hours';

export function middleware(req: NextRequest) {
  const id = req.cookies.get(SESSION_COOKIE)?.value;
  const loggedIn = !!id && !sessionClosedFor(id); // sessions past their login's cut-off count as logged out
  const { pathname } = req.nextUrl;

  if (pathname.startsWith('/calendar') && !loggedIn) {
    return NextResponse.redirect(new URL('/', req.url));
  }
  if ((pathname === '/' || pathname === '/employee') && loggedIn) {
    return NextResponse.redirect(new URL('/calendar', req.url));
  }
  return NextResponse.next();
}

export const config = { matcher: ['/', '/employee', '/calendar/:path*'] };
