import { NextResponse } from 'next/server';
import { d1Batch, d1Configured } from '@/lib/d1';
import { isTestEntry, upsertEntry, type AdminRow } from '@/lib/entries';
import { moveNamedEntries } from '@/lib/name-emails';
import { GET as list } from '../list/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Copies every calendar in R2 into the D1 `entries` table (same columns as the Excel). Safe to run repeatedly.
export async function POST() {
  if (!d1Configured()) return NextResponse.json({ error: 'Database not configured (CF_API_TOKEN / D1_DATABASE_ID).' }, { status: 503 });
  // Employees added by name whose email is now known (EMPLOYEE_EMAILS) are filed under the email first.
  try {
    const gone = await moveNamedEntries();
    if (gone.length) await d1Batch(gone.map((k) => ({ sql: 'DELETE FROM entries WHERE r2_key = ?', params: [k] })));
  } catch (e) {
    return NextResponse.json({ error: `Moving a named entry failed: ${String(e)}` }, { status: 502 });
  }
  const data = (await (await list()).json()) as { rows?: AdminRow[]; error?: string };
  if (!data.rows) return NextResponse.json({ error: data.error || 'Could not list R2.' }, { status: 500 });
  const rows = data.rows.filter((r) => !isTestEntry(r.id));

  const stmts = rows.map(upsertEntry);
  try {
    for (let i = 0; i < stmts.length; i += 50) await d1Batch(stmts.slice(i, i + 50));
    return NextResponse.json({ synced: stmts.length });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
