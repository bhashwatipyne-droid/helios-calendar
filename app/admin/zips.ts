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

type FileSink = { write(d: BlobPart): Promise<void>; close(): Promise<void> };
type SaveHandle = { createWritable(): Promise<FileSink> };
export const canSaveFile = () => typeof window !== 'undefined' && 'showSaveFilePicker' in window;
export const pickZipFile = (name: string) => (window as unknown as { showSaveFilePicker(o: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }): Promise<SaveHandle> }).showSaveFilePicker({ suggestedName: name, types: [{ description: 'Zip', accept: { 'application/zip': ['.zip'] } }] });

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (d: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/**
 * Streams everything into ONE zip file on disk (ZIP64, stored, so it can pass 4 GB). Only one batch of files is in memory at a time,
 * so there is no 60-file limit. The zip is written straight to the file the user picked.
 */
export async function saveOneZip(handle: SaveHandle, entries: { key: string; path: string }[], onProgress: (done: number) => void, format: 'jpg' | 'tif' = 'jpg'): Promise<void> {
  const out = await handle.createWritable();
  const enc = new TextEncoder();
  const pathOf = new Map(entries.map((e) => [e.key, e.path]));
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const central: { name: Uint8Array; crc: number; size: number; offset: number }[] = [];
  let offset = 0;
  let n = 0;
  const put = async (b: BlobPart, len: number) => { await out.write(b); offset += len; };
  try {
    for (let i = 0; i < entries.length; i += 50) {
      const urls = await sign(entries.slice(i, i + 50).map((e) => e.key));
      const par = format === 'tif' ? 2 : 4;
      for (let j = 0; j < urls.length; j += par) {
        const got = await Promise.all(urls.slice(j, j + par).map(async ({ key, url }) => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(key);
          const path = pathOf.get(key) ?? key;
          const data = format === 'tif' ? await jpegToTiff(await res.blob()) : new Uint8Array(await res.arrayBuffer());
          return { name: enc.encode((format === 'tif' ? tifName(path) : path).split('/').map(safe).join('/')), data };
        }));
        for (const { name, data } of got) {
          const crc = crc32(data);
          const h = new DataView(new ArrayBuffer(30));
          h.setUint32(0, 0x04034b50, true); h.setUint16(4, 45, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
          h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
          h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
          central.push({ name, crc, size: data.length, offset });
          await put(h.buffer, 30);
          await put(name as BlobPart, name.length);
          await put(data as BlobPart, data.length);
          onProgress(++n);
        }
      }
    }
    const cdStart = offset;
    for (const e of central) {
      const big = e.offset >= 0xffffffff;
      const h = new DataView(new ArrayBuffer(46));
      h.setUint32(0, 0x02014b50, true); h.setUint16(4, 45, true); h.setUint16(6, 45, true); h.setUint16(8, 0x0800, true); h.setUint16(10, 0, true);
      h.setUint16(12, dosTime, true); h.setUint16(14, dosDate, true); h.setUint32(16, e.crc, true);
      h.setUint32(20, e.size, true); h.setUint32(24, e.size, true); h.setUint16(28, e.name.length, true); h.setUint16(30, big ? 12 : 0, true);
      h.setUint32(42, big ? 0xffffffff : e.offset, true);
      await put(h.buffer, 46);
      await put(e.name as BlobPart, e.name.length);
      if (big) {
        const x = new DataView(new ArrayBuffer(12));
        x.setUint16(0, 1, true); x.setUint16(2, 8, true); x.setBigUint64(4, BigInt(e.offset), true);
        await put(x.buffer, 12);
      }
    }
    const cdSize = offset - cdStart;
    const z = new DataView(new ArrayBuffer(56 + 20 + 22));
    z.setUint32(0, 0x06064b50, true); z.setBigUint64(4, BigInt(44), true); z.setUint16(12, 45, true); z.setUint16(14, 45, true);
    z.setBigUint64(24, BigInt(central.length), true); z.setBigUint64(32, BigInt(central.length), true); z.setBigUint64(40, BigInt(cdSize), true); z.setBigUint64(48, BigInt(cdStart), true);
    z.setUint32(56, 0x07064b50, true); z.setBigUint64(64, BigInt(offset), true); z.setUint32(72, 1, true);
    z.setUint32(76, 0x06054b50, true); z.setUint16(84, 0xffff, true); z.setUint16(86, 0xffff, true); z.setUint32(88, 0xffffffff, true); z.setUint32(92, 0xffffffff, true);
    await put(z.buffer, z.byteLength);
    await out.close();
  } catch (e) {
    try { await out.close(); } catch { /* ignore */ }
    throw e;
  }
}
