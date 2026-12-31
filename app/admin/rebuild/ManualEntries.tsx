'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { drawCalendar, loadImage } from '@/lib/calendar';
import { CROP_MAX_W, MIN_SHARP_W, idFromFileName, cropRect, defaultPy } from '@/lib/crop';
import { canvasToJpeg, photoToJpeg } from '@/lib/export';
import { placeOf } from '@/lib/folders';
import { employeeEmail, isEmployeeId } from '@/lib/auth';
import type { AdminRow } from '../../api/admin/list/route';

const TRIES = 3;
const VIEW_W = 300; // crop window shown on screen (4:3)

type Item = {
  id: string;
  fileName: string;
  src: string; // object URL of the picked file
  img: HTMLImageElement | null;
  zoom: number;
  px: number;
  py: number;
  state: 'ready' | 'saving' | 'saved' | 'failed';
  why?: string;
};

async function put(url: string, blob: Blob): Promise<string> {
  try {
    const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    return r.ok ? '' : `R2 PUT HTTP ${r.status}`;
  } catch (e) {
    return e instanceof Error ? e.message : 'network error';
  }
}

/** The photo cut to the chosen 4:3 window, never enlarged, at most 2480 px wide. */
function cutPhoto(it: Item): HTMLCanvasElement | null {
  if (!it.img) return null;
  const r = cropRect(it.img.naturalWidth, it.img.naturalHeight, it.zoom, it.px, it.py);
  const w = Math.min(Math.round(r.w), CROP_MAX_W);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = Math.round((w * 3) / 4);
  const x = c.getContext('2d');
  if (!x) return null;
  x.imageSmoothingQuality = 'high';
  x.drawImage(it.img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  return c;
}

/** The cut photo as an image the calendar drawing can take (lossless, so the calendar is made from exactly what is cropped). */
async function cutImage(it: Item): Promise<HTMLImageElement> {
  const c = cutPhoto(it);
  if (!c) throw new Error('photo could not be read');
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/png'));
  if (!blob) throw new Error('photo could not be read');
  const url = URL.createObjectURL(blob);
  const img = await loadImage(url);
  URL.revokeObjectURL(url);
  if (!img) throw new Error('photo could not be read');
  return img;
}

function CropBox({ it, onChange }: { it: Item; onChange: (p: Partial<Item>) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  useEffect(() => {
    const c = ref.current;
    if (!c || !it.img) return;
    const r = cropRect(it.img.naturalWidth, it.img.naturalHeight, it.zoom, it.px, it.py);
    const x = c.getContext('2d');
    if (!x) return;
    x.imageSmoothingQuality = 'high';
    x.drawImage(it.img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
  }, [it.img, it.zoom, it.px, it.py]);

  if (!it.img) return <div style={{ width: VIEW_W, height: (VIEW_W * 3) / 4, background: '#eee' }} />;
  const W = it.img.naturalWidth;
  const H = it.img.naturalHeight;
  const r = cropRect(W, H, it.zoom, it.px, it.py);
  const roomX = W - r.w;
  const roomY = H - r.h;
  const scale = r.w / VIEW_W; // source px per screen px

  return (
    <canvas
      ref={ref}
      width={VIEW_W * 2}
      height={(VIEW_W * 3) / 2}
      aria-label={`Crop for ${it.id}: drag to move`}
      style={{ width: VIEW_W, height: (VIEW_W * 3) / 4, border: '1px solid #E6E2DA', cursor: 'grab', touchAction: 'none', display: 'block' }}
      onPointerDown={(e) => {
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, px: it.px, py: it.py };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const px = roomX > 0 ? d.px - ((e.clientX - d.x) * scale) / roomX : d.px;
        const py = roomY > 0 ? d.py - ((e.clientY - d.y) * scale) / roomY : d.py;
        onChange({ px: Math.min(1, Math.max(0, px)), py: Math.min(1, Math.max(0, py)) });
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
    />
  );
}

export default function ManualEntries({ token, running, setRunning }: { token: string; running: boolean; setRunning: (b: boolean) => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [existing, setExisting] = useState<Set<string> | null>(null);
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState<string[]>([]);
  const [replace, setReplace] = useState(false); // on = re-cropped photos may overwrite calendars that are already saved
  const [extra, setExtra] = useState(false); // on = ARNs that already have a calendar get one more, nothing is overwritten
  const queue = useRef<Promise<void>>(Promise.resolve());
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const sigs = useRef<Record<string, string>>({});

  const loadExisting = useCallback(async () => {
    const r = await fetch('/api/admin/list');
    const j = (await r.json()) as { rows?: AdminRow[] };
    setExisting(new Set((j.rows ?? []).map((x) => x.id)));
  }, []);

  useEffect(() => {
    void loadExisting().catch(() => setNote('Could not read which entries already exist.'));
  }, [loadExisting]);

  const pick = async (files: FileList | null) => {
    if (!files) return;
    const next: Item[] = [];
    const skip: string[] = [];
    const seen = new Set(items.map((i) => i.id));
    for (const f of Array.from(files)) {
      const id = idFromFileName(f.name);
      if (!id) { skip.push(`${f.name} (no ARN or helioscapital.in email in the file name)`); continue; }
      if (seen.has(id)) { skip.push(`${f.name} (a second file for ${id})`); continue; }
      seen.add(id);
      const src = URL.createObjectURL(f);
      const img = await loadImage(src);
      next.push({ id, fileName: f.name, src, img, zoom: 1, px: 0.5, py: img ? defaultPy(img.naturalWidth, img.naturalHeight) : 0.5, state: 'ready', why: img ? undefined : 'file could not be read as a picture' });
    }
    next.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
    setSkipped(skip);
    setItems((cur) => [...cur, ...next].sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true })));
    setSaved([]);
  };

  const change = (id: string, p: Partial<Item>) => setItems((cur) => cur.map((i) => (i.id === id ? { ...i, ...p } : i)));

  // Whole-calendar preview, redrawn a moment after the crop stops changing; one at a time so only one 24 MB page is in memory.
  useEffect(() => {
    for (const it of items) {
      if (!it.img || it.state === 'saved') continue;
      const sig = `${it.zoom}|${it.px}|${it.py}`;
      if (sigs.current[it.id] === sig) continue;
      sigs.current[it.id] = sig;
      clearTimeout(timers.current[it.id]);
      timers.current[it.id] = setTimeout(() => {
        queue.current = queue.current.then(async () => {
          try {
            const photo = await cutImage(it);
            const full = await drawCalendar(photo);
            const small = document.createElement('canvas');
            small.width = 330;
            small.height = Math.round((330 * full.height) / full.width);
            small.getContext('2d')?.drawImage(full, 0, 0, small.width, small.height);
            full.width = full.height = 0;
            setPreviews((p) => ({ ...p, [it.id]: small.toDataURL('image/jpeg', 0.85) }));
          } catch {
            /* the preview just stays as it was */
          }
        });
      }, 350);
    }
  }, [items]);

  const placeFolder = (id: string) => {
    const p = placeOf(id);
    return p ? { p, label: p.rm === 'Employees' ? 'Employees' : `${p.rm} / ${p.city} / ${p.pincode}` } : null;
  };
  const problem = (it: Item): string => {
    if (!it.img) return it.why ?? 'file could not be read';
    if (!placeOf(it.id)) return 'not in the BDM sheet, so there is no folder for it';
    if (extra && !isEmployeeId(it.id)) return ''; // saved next to what is there, under its own file name
    if (replace && existing?.has(it.id)) return ''; // same key, so the new calendar and photo take the old ones' place
    if (existing?.has(it.id) || (!isEmployeeId(it.id) && existing?.has(`ARN-${it.id.slice(4).padStart(6, '0')}`))) return 'already has a calendar saved';
    return '';
  };
  const sharp = (it: Item) => (it.img ? cropRect(it.img.naturalWidth, it.img.naturalHeight, it.zoom, it.px, it.py).w >= MIN_SHARP_W : true);

  const todo = items.filter((i) => i.state !== 'saved' && !problem(i));

  const saveAll = async () => {
    if (!todo.length) return;
    setRunning(true);
    setNote('');
    const done: string[] = [];
    try {
      await loadExisting().catch(() => undefined); // never overwrite someone who saved while this page was open
      const fresh = todo.filter((i) => !problem(i));
      for (let i = 0; i < fresh.length; i += 10) {
        const batch = fresh.slice(i, i + 10);
        const res = await fetch('/api/admin/manual-urls', { method: 'POST', headers: { 'x-rebuild-token': token.trim() }, body: JSON.stringify({ ids: batch.map((b) => b.id), copy: extra }) });
        if (!res.ok) {
          setNote(res.status === 401 ? 'That token is wrong.' : res.status === 403 ? 'Saving is switched off on the server (REBUILD_TOKEN is not set).' : `Could not get upload links (HTTP ${res.status}).`);
          break;
        }
        const urls = ((await res.json()) as { urls: { id: string; calendar: { key: string; url: string }; photo: { url: string } }[] }).urls;
        for (const it of batch) {
          const u = urls.find((x) => x.id === it.id);
          change(it.id, { state: 'saving', why: undefined });
          let why = u ? 'failed' : 'no link';
          for (let t = 0; u && t < TRIES && why; t++) {
            try {
              const photo = await cutImage(it);
              const canvas = await drawCalendar(photo);
              const jpeg = await canvasToJpeg(canvas);
              canvas.width = canvas.height = 0;
              if (jpeg.size < 200_000) throw new Error(`calendar looks too small (${jpeg.size} bytes)`);
              const pj = await photoToJpeg(photo);
              why = await put(u.photo.url, pj); // photo first: a calendar without its photo is the thing we are fixing
              if (!why) why = await put(u.calendar.url, jpeg);
            } catch (e) {
              why = e instanceof Error ? e.message : 'failed';
            }
          }
          if (why) change(it.id, { state: 'failed', why });
          else {
            change(it.id, { state: 'saved' });
            done.push(u!.calendar.key);
          }
        }
      }
    } catch (e) {
      setNote(`Stopped: ${e instanceof Error ? e.message : e}`);
    }
    setSaved((s) => [...s, ...done]);
    if (done.length) {
      try {
        const r = await fetch('/api/admin/sync-db', { method: 'POST' });
        setNote((n) => n || (r.ok ? `${done.length} saved and added to the database.` : 'Saved, but the database refresh failed. Run "Sync to database" in /admin/ops.'));
      } catch {
        setNote('Saved, but the database refresh failed. Run "Sync to database" in /admin/ops.');
      }
      await loadExisting().catch(() => undefined);
    }
    setRunning(false);
  };

  return (
    <section className="ad-card">
      <div className="ad-card-h">
        <div>
          <h2>Add missed entries (new distributors and employees)</h2>
          <p>
            Pick the photo files (the file name must contain the ARN, like <b>ARN-25839.jpeg</b>, or for an employee the work email, like <b>vedika_dhuri@helioscapital.in.jpg</b>). Each one is filed under its RM, city and pincode from the BDM sheet,
            made into a calendar on the new design and added to the database. Check every preview and drag the photo to frame the face before saving. Nothing is saved until you press Save.
          </p>
        </div>
      </div>
      <div className="ad-pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
        <label className="ad-btn" style={{ cursor: 'pointer' }}>
          Choose photos
          <input type="file" accept="image/*" multiple hidden onChange={(e) => { void pick(e.target.files); e.target.value = ''; }} aria-label="Choose photos" />
        </label>
        <button type="button" className="ad-btn primary" disabled={running || !token.trim() || !todo.length} onClick={() => void saveAll()}>
          {extra ? 'Save extra' : replace ? 'Save / replace' : 'Save'} {todo.length} calendar{todo.length === 1 ? '' : 's'}
        </button>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
          <input type="checkbox" checked={replace} disabled={running} onChange={(e) => { setReplace(e.target.checked); if (e.target.checked) setExtra(false); }} />
          Replace calendars that are already saved
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
          <input type="checkbox" checked={extra} disabled={running} onChange={(e) => { setExtra(e.target.checked); if (e.target.checked) setReplace(false); }} />
          Add as an extra copy (keeps the saved one)
        </label>
        {!token.trim() && <span className="ad-count">Enter the token at the top to save.</span>}
      </div>
      {note && <div className="ad-alert" role="status"><span>{note}</span></div>}
      {skipped.length > 0 && (
        <div className="ad-pad"><b>Skipped:</b> {skipped.join(' · ')}</div>
      )}
      {items.length > 0 && (
        <div className="ad-pad" style={{ display: 'grid', gap: 18 }}>
          {items.map((it) => {
            const f = placeFolder(it.id);
            const bad = it.state === 'saved' ? '' : problem(it); // once saved it naturally "already has a calendar"
            const rmPending = f?.p.rm === 'Pending';
            return (
              <div key={it.id} style={{ display: 'flex', gap: 20, flexWrap: 'wrap', borderTop: '1px solid #E6E2DA', paddingTop: 14, opacity: it.state === 'saved' ? 0.7 : 1 }}>
                <div>
                  <CropBox it={it} onChange={(p) => change(it.id, p)} />
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, fontSize: 13 }}>
                    Zoom
                    <input type="range" min={1} max={4} step={0.05} value={it.zoom} disabled={it.state === 'saved'} onChange={(e) => change(it.id, { zoom: Number(e.target.value) })} aria-label={`Zoom ${it.id}`} />
                  </label>
                </div>
                <div style={{ flex: '1 1 260px', minWidth: 240 }}>
                  <h3 style={{ margin: '0 0 4px' }}>{isEmployeeId(it.id) ? employeeEmail(it.id) : it.id}{f?.p.name ? ` · ${f.p.name}` : ''}</h3>
                  <div style={{ fontSize: 13, color: '#5b5750' }}>{f ? `Goes to: ${f.label}` : 'Not in the BDM sheet'}</div>
                  <div style={{ fontSize: 13, color: '#5b5750' }}>File: {it.fileName}{it.img ? ` · ${it.img.naturalWidth}×${it.img.naturalHeight}` : ''}</div>
                  {rmPending && <div style={{ fontSize: 13, color: '#9a5b00', marginTop: 4 }}>RM is &quot;Pending&quot; in the sheet, so this is filed under Pending until the RM is known.</div>}
                  {!sharp(it) && !bad && <div style={{ fontSize: 13, color: '#9a5b00', marginTop: 4 }}>This crop is smaller than the photo opening (973 px), so it may print a little soft. Zoom out if you can.</div>}
                  {!bad && it.state === 'ready' && !extra && existing?.has(it.id) && <div style={{ fontSize: 13, color: '#9a5b00', marginTop: 4 }}>Will replace the calendar and photo already saved.</div>}
                  {bad && <div style={{ fontSize: 13, color: '#b00020', marginTop: 4 }}>Will not be saved: {bad}.</div>}
                  <div style={{ fontSize: 13, marginTop: 6 }}>
                    {it.state === 'saving' && 'Saving…'}
                    {it.state === 'saved' && '✓ Saved and added to the database'}
                    {it.state === 'failed' && <span style={{ color: '#b00020' }}>Failed: {it.why}</span>}
                  </div>
                  <button type="button" className="ad-btn" style={{ marginTop: 8 }} disabled={running || it.state === 'saved'} onClick={() => { URL.revokeObjectURL(it.src); setItems((c) => c.filter((x) => x.id !== it.id)); }}>Remove</button>
                </div>
                <div>
                  {previews[it.id] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={previews[it.id]} alt={`Calendar preview ${it.id}`} style={{ width: 200, border: '1px solid #E6E2DA', display: 'block' }} />
                  ) : (
                    <div style={{ width: 200, height: 257, background: '#f3f0ea', display: 'grid', placeItems: 'center', fontSize: 12 }}>Preview…</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {saved.length > 0 && (
        <div className="ad-pad">
          <b>Straight from storage:</b>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 8 }}>
            {saved.map((key) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={key} src={`/api/admin/thumb?k=${encodeURIComponent(key)}&v=${Date.now()}`} alt={key.split('/').pop()} style={{ width: 160, border: '1px solid #E6E2DA' }} />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

