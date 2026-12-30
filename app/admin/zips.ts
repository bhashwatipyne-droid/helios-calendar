import { zipSync } from 'fflate';
import { holeFor } from '@/lib/calendar';
import { encodeTiff } from '@/lib/tiff';
import type { AdminRow } from '../api/admin/list/route';

export const UNFILED = 'Not filed yet (old files)';
/** Where a file sits in a zip or folder: City/<RM>_<Dealer>_<ARN>.ext for calendars, Employees/... for staff; photos keep their plain name. */
export const zipPath = (r: AdminRow, key: string) => {
  const file = key.split('/').pop() ?? key;
  const name = r.rm && key.startsWith('calendars/') ? `${r.rm}_${file}` : file;
  const city = r.city.trim();
  const folder = r.rm === 'Employees' ? 'Employees' : city && city.toLowerCase() !== 'unknown' ? city : 'No city';
  return `${folder}/${name}`;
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
export const pdfName = (name: string) => name.replace(/\.jpe?g$/i, '.pdf');
export type Format = 'jpg' | 'tif' | 'pdf';
/** File name for the chosen format (JPEG keeps its name). */
export const nameFor = (name: string, f: Format) => (f === 'tif' ? tifName(name) : f === 'pdf' ? pdfName(name) : name);

/** Width, height and colour channels of a JPEG, read from its header. */
function jpegInfo(b: Uint8Array) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], n: b[i + 9] };
    i += 2 + ((b[i + 2] << 8) | b[i + 3]);
  }
  throw new Error('not a JPEG');
}

/**
 * Wraps a JPEG in a one-page PDF without re-encoding it (so no quality loss and the file stays about the same size).
 * The page is the full bleed size at 300 ppi; for the 2195 x 2795 calendar the TrimBox marks the 4 mm bleed edge for the printer.
 */
export function jpegToPdf(jpeg: Uint8Array): Uint8Array {
  const { w, h, n } = jpegInfo(jpeg);
  return buildPdf(w, h, n === 1 ? '/DeviceGray' : n === 4 ? '/DeviceCMYK' : '/DeviceRGB', '/DCTDecode', jpeg);
}

/** One-page PDF at 300 ppi around an already-encoded image stream (see jpegToPdf). */
function buildPdf(w: number, h: number, cs: string, filter: string, image: Uint8Array): Uint8Array {
  const k = 72 / 300;
  const f = (v: number) => (v * k).toFixed(2);
  const enc = new TextEncoder();
  const bleed = w === 2195 && h === 2795 ? 47 : 0;
  const content = `q ${f(w)} 0 0 ${f(h)} 0 0 cm /Im0 Do Q`;
  const parts: Uint8Array[] = [];
  const offs: number[] = [];
  let len = 0;
  const add = (x: string | Uint8Array) => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); len += u.length; };
  const obj = (id: number, body: string, stream?: Uint8Array) => {
    offs[id] = len;
    add(`${id} 0 obj\n${body}`);
    if (stream) { add('\nstream\n'); add(stream); add('\nendstream'); }
    add('\nendobj\n');
  };
  add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f(w)} ${f(h)}] /BleedBox [0 0 ${f(w)} ${f(h)}] /TrimBox [${f(bleed)} ${f(bleed)} ${f(w - bleed)} ${f(h - bleed)}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${cs} /BitsPerComponent 8 /Filter ${filter} /Length ${image.length} >>`, image);
  obj(5, `<< /Length ${content.length} >>`, enc.encode(content));
  const xref = len;
  let x = 'xref\n0 6\n0000000000 65535 f \n';
  for (let i = 1; i <= 5; i++) x += `${String(offs[i]).padStart(10, '0')} 00000 n \n`;
  add(`${x}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let p = 0;
  for (const u of parts) { out.set(u, p); p += u.length; }
  return out;
}

/** Same page as jpegToPdf, but the picture is converted to CMYK (FOGRA39 coated) and stored losslessly (zlib), for the printer. */
export async function cmykPdfFromRgba(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const { rgbaToCmyk, deflate } = await import('@/lib/cmyk');
  return buildPdf(w, h, '/DeviceCMYK', '/FlateDecode', await deflate(rgbaToCmyk(rgba, w, h)));
}

/** Decodes a calendar JPEG (RGB) and returns it as a one-page CMYK PDF. */
export async function jpegToCmykPdf(jpeg: Uint8Array): Promise<Uint8Array> {
  const bmp = await createImageBitmap(new Blob([jpeg as BlobPart], { type: 'image/jpeg' }));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const x = c.getContext('2d', { willReadFrequently: true });
  if (!x) throw new Error('canvas');
  x.drawImage(bmp, 0, 0);
  bmp.close();
  const { data } = x.getImageData(0, 0, c.width, c.height);
  const out = await cmykPdfFromRgba(data, c.width, c.height);
  c.width = c.height = 0;
  return out;
}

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
export async function zipFiles(entries: { key: string; path: string }[], onProgress: (done: number) => void, format: Format = 'jpg'): Promise<Blob> {
  const pathOf = new Map(entries.map((e) => [e.key, e.path]));
  const files: Record<string, Uint8Array> = {};
  const urls = await sign(entries.map((e) => e.key));
  let n = 0;
  const one = async ({ key, url }: { key: string; url: string }) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(key);
    const path = pathOf.get(key) ?? key;
    if (format === 'tif') files[tifName(path)] = await jpegToTiff(await res.blob());
    else if (format === 'pdf') files[pdfName(path)] = await jpegToCmykPdf(new Uint8Array(await res.arrayBuffer()));
    else files[path] = new Uint8Array(await res.arrayBuffer());
    onProgress(++n);
  };
  for (let i = 0; i < urls.length; i += format === 'jpg' ? 4 : 2) await Promise.all(urls.slice(i, i + (format === 'jpg' ? 4 : 2)).map(one));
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
 * Writes each file straight into a folder on disk (City/file), one at a time, so there is no zip and no size limit.
 * Files already there are skipped, so a stopped run can be started again on the same folder.
 */
export async function saveToFolder(root: DirHandle, entries: { key: string; path: string }[], onProgress: (done: number) => void, format: Format = 'jpg'): Promise<{ skipped: number }> {
  const pathOf = new Map(entries.map((e) => [e.key, e.path]));
  let n = 0;
  let skipped = 0;
  for (let i = 0; i < entries.length; i += 50) {
    const urls = await sign(entries.slice(i, i + 50).map((e) => e.key));
    const one = async ({ key, url }: { key: string; url: string }) => {
      const parts = (pathOf.get(key) ?? key).split('/').map(safe);
      const name = nameFor(parts[parts.length - 1], format);
      let dir = root;
      for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
      try {
        if ((await (await dir.getFileHandle(name)).getFile()).size > 0) { skipped++; onProgress(++n); return; }
      } catch { /* not there yet */ }
      const res = await fetch(url);
      if (!res.ok) throw new Error(key);
      const data = format === 'tif' ? await jpegToTiff(await res.blob()) : format === 'pdf' ? await jpegToCmykPdf(new Uint8Array(await res.arrayBuffer())) : new Uint8Array(await res.arrayBuffer());
      const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await w.write(data as BlobPart);
      await w.close();
      onProgress(++n);
    };
    const par = format === 'jpg' ? 4 : 2;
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
export async function saveOneZip(handle: SaveHandle, entries: { key: string; path: string }[], onProgress: (done: number) => void, format: Format = 'jpg'): Promise<void> {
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
      const par = format === 'jpg' ? 4 : 2;
      for (let j = 0; j < urls.length; j += par) {
        const got = await Promise.all(urls.slice(j, j + par).map(async ({ key, url }) => {
          const res = await fetch(url);
          if (!res.ok) throw new Error(key);
          const path = pathOf.get(key) ?? key;
          const data = format === 'tif' ? await jpegToTiff(await res.blob()) : format === 'pdf' ? await jpegToCmykPdf(new Uint8Array(await res.arrayBuffer())) : new Uint8Array(await res.arrayBuffer());
          return { name: enc.encode(nameFor(path, format).split('/').map(safe).join('/')), data };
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
