import { NextResponse } from 'next/server';
import { isAllowedKey } from '@/lib/folders';
import { presign } from '@/lib/r2';

/** Presigned GET URLs (1 hour) for the given storage keys. Body: { keys: string[] } */
export async function POST(req: Request) {
  const { keys } = ((await req.json().catch(() => null)) ?? {}) as { keys?: string[] };
  if (!Array.isArray(keys) || keys.length > 100 || !keys.every((k) => typeof k === 'string')) {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }
  const urls = await Promise.all(keys.filter(isAllowedKey).map(async (key) => ({ key, url: await presign('GET', key, 3600) })));
  return NextResponse.json({ urls });
}
