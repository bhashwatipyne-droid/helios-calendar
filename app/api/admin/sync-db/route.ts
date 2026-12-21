import { NextResponse } from 'next/server';
import { employeeEmail } from '@/lib/auth';
import { d1Batch, d1Configured } from '@/lib/d1';
import { GET as list } from '../list/route';
import type { AdminRow } from '../list/route';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Same exclusions as the Excel exports.
const TEST = new Set(['ARN-00000', 'ARN-12345', 'ARN-0000', 'ARN-1234', 'ARN-121121', 'ARN-999999', 'ARN-123456', 'ARN-666789', 'ARN-456123', 'ARN-363636', 'ARN-666666', 'ARN-000000', 'ARN-222222', 'ARN-121212', '9167488604', '9971240225']);
const SUSPECT = new Set(['EMP-abc_at_helioscapital.in', 'EMP-aaa_at_helioscapital.in', 'EMP-uhn_at_helioscapital.in']);

function ist(iso: string) {
  const d = new Date(new Date(iso).getTime() + 5.5 * 3600 * 1000);
  return d.toISOString().slice(0, 16).replace('T', ' ');
}
function note(r: AdminRow) {
  if (SUSPECT.has(r.id)) return 'Employee; looks like a test entry';
  if (r.id.startsWith('EMP-')) return 'Employee';
  if (r.rm === 'Unmapped') return 'ARN not in BDM sheet';
  if (!r.rm) return 'Old file, not yet filed';
  if (/^ARN-0\d+/.test(r.id)) return 'Zero-padded login; matched to ARN-' + r.id.slice(4).replace(/^0+/, '');
  return '';
}

// Copies every calendar in R2 into the D1 `entries` table (same columns as the Excel). Safe to run repeatedly.
export async function POST() {
  if (!d1Configured()) return NextResponse.json({ error: 'Database not configured (CF_API_TOKEN / D1_DATABASE_ID).' }, { status: 503 });
  const data = (await (await list()).json()) as { rows?: AdminRow[]; error?: string };
  if (!data.rows) return NextResponse.json({ error: data.error || 'Could not list R2.' }, { status: 500 });
  const rows = data.rows.filter((r) => !TEST.has(r.id));

  const upsert = `INSERT INTO entries (arn_employee, dealer_name, rm, city, pincode, address, last_saved_ist, photo_stored, calendar_size_kb, note, r2_key)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(r2_key) DO UPDATE SET arn_employee=excluded.arn_employee, dealer_name=excluded.dealer_name, rm=excluded.rm, city=excluded.city, pincode=excluded.pincode,
      address=excluded.address, last_saved_ist=excluded.last_saved_ist, photo_stored=excluded.photo_stored, calendar_size_kb=excluded.calendar_size_kb, note=excluded.note`;
  const stmts = rows.map((r) => {
    const emp = r.id.startsWith('EMP-');
    return {
      sql: upsert,
      params: [emp ? employeeEmail(r.id) : r.id, r.name, r.rm || (emp ? 'Employees' : ''), r.city, r.pincode, r.address, ist(r.updated), r.photoKey ? 'Yes' : 'No', Math.round(r.size / 1024), note(r), r.key],
    };
  });
  try {
    for (let i = 0; i < stmts.length; i += 50) await d1Batch(stmts.slice(i, i + 50));
    return NextResponse.json({ synced: stmts.length });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
