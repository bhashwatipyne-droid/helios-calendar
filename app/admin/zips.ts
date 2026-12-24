import { zipSync } from 'fflate';
import { holeFor } from '@/lib/calendar';
import { encodeTiff } from '@/lib/tiff';
import type { AdminRow } from '../api/admin/list/route';

export const UNFILED = 'Not filed yet (old files)';
/** Where a file sits in a zip: RM/City/<RM>_<Dealer>_<ARN>.ext for calendars (the design team's Output tree); photos keep their plain name. */
export const zipPath = (r: AdminRow, key: string) => {
  const file = key.split('/').pop() ?? key;
  const name = r.rm && key.startsWith('calendars/') ? `${r.rm}_${file}` : file;
  return `${r.rm || UNFILED}/${r.city ? `${r.city}/` : ''}${name}`;
};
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

/** Most TIFFs one zip may hold: each is about 8-15 MB and the browser builds the zip in memory. */
export const TIFF_ZIP_MAX = 60;
export const tifName = (name: string) => name.replace(/\.jpe?g$/i, '.tif');

/** Decodes a JPEG and re-encodes it as a lossless 300 ppi TIFF (same pixels, no further quality loss). */
export async function jpegToTiff(jpeg: Blob): Promise<Uint8Array> {
  const bmp = await createImageBitmap(jpeg);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) throw new Error('canvas');
  x.drawImage(bmp, 0, 0);
  bmp.close();
  const { data } = x.getImageData(0, 0, c.width, c.height);
  const rgb = new Uint8Array(c.width * c.height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) { rgb[j] = data[i]; rgb[j + 1] = data[i + 1]; rgb[j + 2] = data[i + 2]; }
  const out = encodeTiff(rgb, c.width, c.height);
  c.width = c.height = 0;
  return out;
}

/** Downloads each file (a few at a time) and zips them. `path` is where each sits inside the zip. */
export async function zipFiles(entries: { key: string; path: string }[], onProgress: (done: number) => void, format: 'jpg' | 'tif' = 'jpg'): Promise<Blob> {
  const pathOf = new Map(entries.map((e) => [e.key, e.path]));
  const files: Record<string, Uint8Array> = {};
  const urls = await sign(entries.map((e) => e.key));
  let n = 0;
  const one = async ({ key, url }: { key: string; url: string }) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(key);
    const path = pathOf.get(key) ?? key;
    if (format === 'tif') files[tifName(path)] = await jpegToTiff(await res.blob());
    else files[path] = new Uint8Array(await res.arrayBuffer());
    onProgress(++n);
  };
  for (let i = 0; i < urls.length; i += format === 'tif' ? 2 : 4) await Promise.all(urls.slice(i, i + (format === 'tif' ? 2 : 4)).map(one));
  return new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }); // JPEGs and deflated TIFFs are already compressed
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

type DirHandle = { getDirectoryHandle(n: string, o?: { create: boolean }): Promise<DirHandle>; getFileHandle(n: string, o?: { create: boolean }): Promise<{ getFile(): Promise<File>; createWritable(): Promise<{ write(d: BlobPart): Promise<void>; close(): Promise<void> }> }> };
export const canPickFolder = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;
/** Asks the user for a folder (must be called straight from a click). */
export const pickFolder = () => (window as unknown as { showDirectoryPicker(o: { mode: 'readwrite' }): Promise<DirHandle> }).showDirectoryPicker({ mode: 'readwrite' });
const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_').trim() || '_';

/**
 * Writes each file straight into a folder on disk (RM/City/file), one at a time, so there is no zip and no size limit.
 * Files already there are skipped, so a stopped run can be started again on the same folder.
 */
export async function saveToFolder(root: DirHandle, entries: { key: string; path: string }[], onProgress: (done: number) => void, format: 'jpg' | 'tif' = 'jpg'): Promise<{ skipped: number }> {
  const pathOf = new Map(entries.map((e) => [e.key, e.path]));
  let n = 0;
  let skipped = 0;
  for (let i = 0; i < entries.length; i += 50) {
    const urls = await sign(entries.slice(i, i + 50).map((e) => e.key));
    const one = async ({ key, url }: { key: string; url: string }) => {
      const parts = (pathOf.get(key) ?? key).split('/').map(safe);
      const name = format === 'tif' ? tifName(parts[parts.length - 1]) : parts[parts.length - 1];
      let dir = root;
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
      try {
        if ((await (await dir.getFileHandle(name)).getFile()).size > 0) { skipped++; onProgress(++n); return; }
      } catch { /* not there yet */ }
      const res = await fetch(url);
      if (!res.ok) throw new Error(key);
      const data = format === 'tif' ? await jpegToTiff(await res.blob()) : new Uint8Array(await res.arrayBuffer());
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(data as BlobPart);
      await w.close();
      onProgress(++n);
    };
    const par = format === 'tif' ? 2 : 4;
    for (let j = 0; j < urls.length; j += par) await Promise.all(urls.slice(j, j + par).map(one));
  }
  return { skipped };
}
