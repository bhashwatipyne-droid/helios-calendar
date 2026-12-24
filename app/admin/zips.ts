import { zipSync } from 'fflate';
import { holeFor } from '@/lib/calendar';
import type { AdminRow } from '../api/admin/list/route';

export const UNFILED = 'Not filed yet (old files)';
export const zipPath = (r: AdminRow, key: string) => `${r.rm || UNFILED}/${r.city ? `${r.city}/` : ''}${key.split('/').pop()}`;
export const ist = (iso: string) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) : '');

/** Presigned GET URLs. The endpoint takes at most 100 keys per call, so ask in groups. */
export async function sign(keys: string[]) {
  const out: { key: string; url: string }[] = [];
  for (let i = 0; i < keys.length; i += 100) {
    const r = await fetch('/api/admin/sign', { method: 'POST', body: JSON.stringify({ keys: keys.slice(i, i + 100) }) });
    if (!r.ok) throw new Error('sign');
    out.push(...((await r.json()) as { urls: { key: string; url: string }[] }).urls);
  }
  return out;
}

/** Downloads each file (a few at a time) and zips them. `path` is where each sits inside the zip. */
export async function zipFiles(entries: { key: string; path: string }[], onProgress: (done: number) => void): Promise<Blob> {
  const pathOf = new Map(entries.map((e) => [e.key, e.path]));
  const files: Record<string, Uint8Array> = {};
  const urls = await sign(entries.map((e) => e.key));
  let n = 0;
  const one = async ({ key, url }: { key: string; url: string }) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(key);
    files[pathOf.get(key) ?? key] = new Uint8Array(await res.arrayBuffer());
    onProgress(++n);
  };
  for (let i = 0; i < urls.length; i += 4) await Promise.all(urls.slice(i, i + 4).map(one));
  return new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }); // JPEGs are already compressed
}

/**
 * Entries with no separate photo file: cut the photo out of the saved calendar (the photo slot, trimmed a few px so the rounded frame
 * corners don't show). The zip also holds _photo-tracking.csv saying which file belongs to which distributor.
 */
export async function cutPhotosZip(part: AdminRow[], onProgress: (done: number) => void): Promise<Blob> {
  const INSET = 6;
  const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const urls = new Map((await sign(part.map((r) => r.key))).map((u) => [u.key, u.url]));
  const files: Record<string, Uint8Array> = {};
  const sheet: string[][] = [['Photo file (in this zip)', 'ARN / employee', 'Dealer name', 'RM', 'City', 'Pincode', 'Address', 'Calendar saved (IST)', 'Cut from calendar file', 'Status']];
  let n = 0;
  const one = async (r: AdminRow) => {
    const row = [zipPath(r, r.key), r.id, r.name, r.rm, r.city, r.pincode, r.address, ist(r.updated), r.key.split('/').pop() ?? r.id];
    try {
      const res = await fetch(urls.get(r.key) ?? '');
      if (!res.ok) throw new Error(`download ${res.status}`);
      const bmp = await createImageBitmap(await res.blob());
      const hole = holeFor(bmp.width, bmp.height);
          if (!hole) {
        const dims = `${bmp.width}x${bmp.height}`;
        bmp.close();
        sheet.push([...row, `Skipped: calendar is ${dims}, an older layout, needs a manual crop`]);
        return;
      }
      const c = document.createElement('canvas');
      c.width = hole.w - 2 * INSET;
      c.height = hole.h - 2 * INSET;
      c.getContext('2d')?.drawImage(bmp, hole.x + INSET, hole.y + INSET, c.width, c.height, 0, 0, c.width, c.height);
      bmp.close();
      const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.95));
      if (!blob) throw new Error('encode');
      files[zipPath(r, r.key)] = new Uint8Array(await blob.arrayBuffer());
      sheet.push([...row, 'Cut']);
    } catch (e) {
      sheet.push([...row, `Failed: ${e instanceof Error ? e.message : 'error'}`]);
    } finally {
      onProgress(++n);
    }
  };
  for (let i = 0; i < part.length; i += 4) await Promise.all(part.slice(i, i + 4).map(one));
  sheet.sort((a, b) => a[0].localeCompare(b[0]));
  files['_photo-tracking.csv'] = new TextEncoder().encode('\uFEFF' + sheet.map((l) => l.map(cell).join(',')).join('\r\n'));
  return new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' });
}
