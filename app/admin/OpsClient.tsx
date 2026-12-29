'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { zipSync } from 'fflate';
import { saveBlob } from '@/lib/export';
import { holeFor } from '@/lib/calendar';
import { displayLabel, isEmployeeId } from '@/lib/auth';
import type { AdminRow } from '../api/admin/list/route';
import { isNewDesign } from '@/lib/design';
import { TIFF_ZIP_MAX, jpegToCmykPdf, jpegToTiff, pdfName, tifName, zipPath } from './zips';
import './admin.css';

const PAGE = 100;
const UNFILED = 'Not filed yet (old files)';
const DONE_KEY = 'helios-admin-downloaded';
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
const gb = (n: number) => (n > 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : mb(n));
const ist = (iso: string) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) : '');
const istShort = (iso: string) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) : '—');
const slug = (t: string) => t.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** One zip per list, however long (no splitting into parts). */
const chunks = <T,>(list: T[]) => (list.length ? [list] : []);
/** Fixed-size groups (TIFF zips are built in memory, so each holds only a few dozen calendars). */
const chunksOf = <T,>(list: T[], n: number) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, (i + 1) * n));
const BIG_ZIP = 300; // files; above this the browser may run out of memory, so ask first
const byPlace = (a: AdminRow, b: AdminRow) => (a.rm || UNFILED).localeCompare(b.rm || UNFILED) || a.city.localeCompare(b.city) || a.id.localeCompare(b.id);

type Tab = 'printer' | 'people' | 'problems' | 'database';
type PhotoFilter = '' | 'with' | 'without';
type Portal = '' | 'mfd' | 'employee';
type LogRow = { at: string; id: string; stage: string; detail: string; which: string; kb: number; reasons: string[]; online: boolean; connection: string; ua: string };
type Job = { label: string; title: string; done: number; total: number };

const Search = ({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) => (
  <div className="ad-search">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
    <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    {value && <button type="button" className="clr" onClick={() => onChange('')} aria-label="Clear search">✕</button>}
  </div>
);

export default function OpsClient() {
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [year, setYear] = useState(0);
  const [msg, setMsg] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [tab, setTab] = useState<Tab>('printer');

  // Printer tab
  const [rmQ, setRmQ] = useState('');
  const [hideDone, setHideDone] = useState(false);
  const [design, setDesign] = useState<'new' | 'old'>('new'); // printer tab: which calendars the zips hold
  const [fmt, setFmt] = useState<'jpg' | 'tif' | 'pdf'>('jpg'); // printer tab: calendar zips as JPEG or TIFF
  const [done, setDone] = useState<Set<string>>(new Set());

  // Distributors tab
  const [q, setQ] = useState('');
  const [rmFilter, setRmFilter] = useState('');
  const [portal, setPortal] = useState<Portal>('');
  const [photoFilter, setPhotoFilter] = useState<PhotoFilter>('');
  const [page, setPage] = useState(0);
  const [bulkOpen, setBulkOpen] = useState(false);

  // Problems / database
  const [logs, setLogs] = useState<LogRow[] | null>(null);
  const [logsBusy, setLogsBusy] = useState(false);
  const [dbMsg, setDbMsg] = useState('');
  const [dbBusy, setDbBusy] = useState(false);

  const load = useCallback(async () => {
    setState('loading');
    const r = await fetch('/api/admin/list');
    if (!r.ok) {
      setMsg((await r.json().catch(() => ({}))).error ?? 'Could not load the list.');
      return setState('error');
    }
    const d = (await r.json()) as { year: number; rows: AdminRow[] };
    setRows(d.rows);
    setYear(d.year);
    setState('ready');
  }, []);

  useEffect(() => {
    void load();
    try {
      setDone(new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]') as string[]));
    } catch {
      /* storage unavailable: marks just won't persist */
    }
  }, [load]);

  const markDone = (name: string) =>
    setDone((prev) => {
      const next = new Set(prev).add(name);
      try { localStorage.setItem(DONE_KEY, JSON.stringify([...next])); } catch { /* ignore */ }
      return next;
    });
  const clearDone = () => {
    setDone(new Set());
    try { localStorage.removeItem(DONE_KEY); } catch { /* ignore */ }
  };

  async function loadLogs() {
    setLogsBusy(true);
    try {
      const r = await fetch('/api/admin/logs');
      setLogs(r.ok ? ((await r.json()) as { logs: LogRow[] }).logs : []);
    } finally {
      setLogsBusy(false);
    }
  }
  useEffect(() => {
    if (tab === 'problems' && !logs && !logsBusy) void loadLogs();
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  async function sign(keys: string[]) {
    // The sign endpoint takes at most 100 keys per call, so ask in groups.
    const out: { key: string; url: string }[] = [];
    for (let i = 0; i < keys.length; i += 100) {
      const r = await fetch('/api/admin/sign', { method: 'POST', body: JSON.stringify({ keys: keys.slice(i, i + 100) }) });
      if (!r.ok) throw new Error('sign');
      out.push(...((await r.json()) as { urls: { key: string; url: string }[] }).urls);
    }
    return out;
  }

  async function single(key: string) {
    // Open the tab first (inside the click) so pop-up blockers allow it, then point it at the signed URL.
    const w = window.open('', '_blank');
    try {
      const [u] = await sign([key]);
      if (w) w.location.href = u.url;
      else window.open(u.url, '_blank');
    } catch {
      w?.close();
      setMsg('Could not open the file. Please retry.');
    }
  }

  /** Zips the given files. `path` is where each one sits inside the zip: RM / City / Name_ARN.jpg. */
  async function zipBatch(entries: { key: string; path: string }[], label: string, title: string, fileName: string, format: 'jpg' | 'tif' | 'pdf' = 'jpg') {
    setJob({ label, title, done: 0, total: entries.length });
    setMsg('');
    try {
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
        setJob((j) => (j ? { ...j, done: ++n } : j));
      };
      const par = format === 'tif' ? 2 : 4;
      for (let i = 0; i < urls.length; i += par) await Promise.all(urls.slice(i, i + par).map(one));
      const zipped = zipSync(files, { level: 0 }); // JPEGs are already compressed
      saveBlob(new Blob([zipped as BlobPart], { type: 'application/zip' }), fileName);
      markDone(fileName);
    } catch (e) {
      setMsg(`Download of “${title}” failed${e instanceof Error && e.message !== 'sign' ? ` at ${e.message}` : ''}. Check the bucket's CORS allows GET, then retry.`);
    } finally {
      setJob(null);
    }
  }

  /**
   * Older entries have no separate photo file, so cut the photo out of the saved calendar: the photo slot of the calendar, trimmed a few px
   * so the rounded frame corners don't show. Each zip also holds _photo-tracking.csv saying which file belongs to which distributor.
   */
  async function cutPhotos(part: AdminRow[], label: string, title: string, fileName: string) {
    setJob({ label, title, done: 0, total: part.length });
    setMsg('');
    const INSET = 6;
    const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    try {
      const urls = new Map((await sign(part.map((r) => r.key))).map((u) => [u.key, u.url]));
      const files: Record<string, Uint8Array> = {};
      const sheet: string[][] = [['Photo file (in this zip)', 'ARN / employee', 'Dealer name', 'RM', 'City', 'Pincode', 'Address', 'Calendar saved (IST)', 'Cut from calendar file', 'Status']];
      const base = (r: AdminRow) => r.key.split('/').pop() ?? r.id;
      let n = 0;
      const one = async (r: AdminRow) => {
        const row = [zipPath(r, r.key), r.id, r.name, r.rm, r.city, r.pincode, r.address, ist(r.updated), base(r)];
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
          setJob((j) => (j ? { ...j, done: ++n } : j));
        }
      };
      for (let i = 0; i < part.length; i += 4) await Promise.all(part.slice(i, i + 4).map(one)); // a few at a time keeps phones and laptops comfortable
      sheet.sort((a, b) => a[0].localeCompare(b[0]));
      files['_photo-tracking.csv'] = new TextEncoder().encode('\uFEFF' + sheet.map((l) => l.map(cell).join(',')).join('\r\n'));
      saveBlob(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }), fileName);
      markDone(fileName);
    } catch (e) {
      setMsg(`Could not cut the photos${e instanceof Error ? ` (${e.message})` : ''}. Please retry.`);
    } finally {
      setJob(null);
    }
  }

  // ---------- Derived data ----------
  const byRm = useMemo(() => {
    const m = new Map<string, AdminRow[]>();
    for (const r of rows) {
      const k = r.rm || UNFILED;
      const l = m.get(k);
      if (l) l.push(r);
      else m.set(k, [r]);
    }
    for (const l of m.values()) l.sort((a, b) => a.city.localeCompare(b.city) || a.id.localeCompare(b.id));
    return m;
  }, [rows]);
  const rmList = useMemo(() => [...byRm.keys()].sort((a, b) => (a === UNFILED ? 1 : b === UNFILED ? -1 : a.localeCompare(b))), [byRm]);
  const totalSize = rows.reduce((s, r) => s + r.size, 0);
  const withPhotoAll = rows.filter((r) => r.photoKey).length;

  const inRm = rmFilter ? byRm.get(rmFilter) ?? [] : rows;
  const needle = q.trim().toLowerCase();
  const shown = useMemo(
    () => inRm.filter((r) => (portal === 'employee' ? isEmployeeId(r.id) : portal === 'mfd' ? !isEmployeeId(r.id) : true) && (photoFilter === 'with' ? !!r.photoKey : photoFilter === 'without' ? !r.photoKey : true) && (!needle || `${displayLabel(r.id)} ${r.id} ${r.name} ${r.city} ${r.pincode} ${r.address}`.toLowerCase().includes(needle))),
    [inRm, portal, photoFilter, needle],
  );
  const pages = Math.max(1, Math.ceil(shown.length / PAGE));
  const pg = Math.min(page, pages - 1);
  useEffect(() => setPage(0), [q, rmFilter, photoFilter, portal]);
  const filtered = !!(needle || rmFilter || photoFilter || portal);
  const empCount = inRm.filter((r) => isEmployeeId(r.id)).length;

  /** Downloads the rows currently shown (after the RM filter and search) as a CSV that opens in Excel. */
  function exportSheet() {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const head = ['ARN / employee', 'Dealer name', 'RM', 'City', 'Pincode', 'Address', 'Last saved (IST)', 'Photo stored', 'Calendar size (KB)', 'Photo file (name in the zips)', 'Photo source', 'Portal'];
    const lines = shown.map((r) => [
      r.id, r.name, r.rm, r.city, r.pincode, r.address, ist(r.updated),
      r.photoKey ? 'Yes' : 'No', Math.round(r.size / 1024),
      zipPath(r, r.photoKey || r.key), r.photoKey ? 'Stored photo' : 'Cut from calendar', isEmployeeId(r.id) ? 'Employee' : 'MFD / ARN',
    ]);
    const csv = '\uFEFF' + [head, ...lines].map((l) => l.map(esc).join(',')).join('\r\n');
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `helios-${year}-distributors${portal === 'employee' ? '-employees' : portal === 'mfd' ? '-mfd' : ''}${rmFilter ? `-${slug(rmFilter)}` : ''}${photoFilter === 'without' ? '-no-photo' : photoFilter === 'with' ? '-with-photo' : ''}-${new Date().toISOString().slice(0, 10)}.csv`);
  }

  /** One button per zip part. `run` starts the download; the button shows progress, then a tick once downloaded in this browser. */
  function ZipButtons({ parts, kind, base, title, run }: { parts: AdminRow[][]; kind: string; base: string; title: string; run: (part: AdminRow[], label: string, title: string, name: string) => void }) {
    if (!parts.length) return <span className="mute">—</span>;
    return (
      <div className="ad-btns">
        {parts.map((part, i) => {
          const label = `${kind}-${base}-${i}`;
          const name = `helios-${year}-${base}${parts.length > 1 ? `-part${i + 1}of${parts.length}` : ''}-${kind}.zip`;
          const t = `${title}${parts.length > 1 ? ` · part ${i + 1} of ${parts.length}` : ''}`;
          const running = job?.label === label;
          const isDone = done.has(name);
          return (
            <button key={label} type="button" className={`ad-btn sm${running ? ' run' : isDone ? ' done' : ''}`} disabled={!!job && !running} title={isDone ? `${name} — downloaded in this browser. Click to download again.` : `Download ${name}`} onClick={() => {
                if (job) return;
                if (part.length > BIG_ZIP && !confirm(`This zip has ${part.length.toLocaleString('en-IN')} files (roughly ${gb(part.length * (totalSize / Math.max(rows.length, 1)))}). Very large zips can fail in the browser. Narrow it by RM or login first if it does.\n\nContinue?`)) return;
                run(part, label, t, name);
              }}>
              {running ? `${job.done}/${job.total}` : isDone ? '✓' : '↓'} {parts.length > 1 ? `Part ${i + 1} · ${part.length}` : `${part.length} ${part.length === 1 ? 'file' : 'files'}`}
            </button>
          );
        })}
      </div>
    );
  }
  const runZip = (kind: 'calendar' | 'photo', format: 'jpg' | 'tif' | 'pdf' = 'jpg') => (part: AdminRow[], label: string, title: string, name: string) =>
    zipBatch(part.map((r) => { const key = kind === 'calendar' ? r.key : r.photoKey; return { key, path: zipPath(r, key) }; }), label, title, name, format);

  // ---------- Render ----------
  if (state === 'loading') return <div className="ad"><div className="ad-loading"><span className="ad-spin" /> Loading calendars…</div></div>;
  if (state === 'error')
    return (
      <div className="ad">
        <main className="ad-main">
          <div className="ad-alert" role="alert">{msg}<button type="button" className="ad-btn sm" onClick={() => void load()}>Retry</button></div>
        </main>
      </div>
    );

  const rmShown = rmList.filter((rm) => {
    if (rmQ && !rm.toLowerCase().includes(rmQ.trim().toLowerCase())) return false;
    if (!(byRm.get(rm) ?? []).some((r) => isNewDesign(r.updated) === (design === 'new'))) return false;
    if (!hideDone) return true;
    const list = byRm.get(rm) ?? [];
    const names = [...chunks(list).map((_, i, a) => `helios-${year}-${slug(rm)}${a.length > 1 ? `-part${i + 1}of${a.length}` : ''}-jpegs.zip`)];
    return names.some((n) => !done.has(n));
  });
  const doneCount = rmList.reduce((s, rm) => {
    const parts = chunks(byRm.get(rm) ?? []);
    return s + parts.filter((_, i) => done.has(`helios-${year}-${slug(rm)}${parts.length > 1 ? `-part${i + 1}of${parts.length}` : ''}-jpegs.zip`)).length;
  }, 0);
  const totalParts = rmList.reduce((s, rm) => s + chunks(byRm.get(rm) ?? []).length, 0);

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'printer', label: 'Printer downloads', count: rmList.length },
    { id: 'people', label: 'Distributors', count: rows.length },
    { id: 'problems', label: 'Save problems', count: logs?.length },
    { id: 'database', label: 'Database' },
  ];

  const tag = `${portal === 'employee' ? 'employees-' : portal === 'mfd' ? 'mfd-' : ''}${photoFilter === 'without' ? 'no-photo' : photoFilter === 'with' ? 'with-photo' : 'all'}${rmFilter ? `-${slug(rmFilter)}` : ''}${needle ? '-search' : ''}`;
  const order = [...shown].sort(byPlace);

  return (
    <div className="ad">
      <header className="ad-top">
        <div className="ad-top-in">
          <div className="ad-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Helios" />
            <h1>{year} calendars · Admin</h1>
            <span>Stored in Cloudflare R2</span>
            <div className="ad-spacer" />
            <button type="button" className="ad-btn sm" onClick={() => void load()} disabled={!!job} title="Reload the list from storage">↻ Refresh</button>
          </div>
          <nav className="ad-tabs" role="tablist">
            {tabs.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className="ad-tab" onClick={() => setTab(t.id)}>
                {t.label}{t.count !== undefined && <span className="ct">{t.count}</span>}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <main className="ad-main">
        <section className="ad-stats" aria-label="Summary">
          <div className="ad-stat"><b>{rows.length.toLocaleString('en-IN')}</b><span>Calendars saved</span></div>
          <div className="ad-stat"><b>{withPhotoAll.toLocaleString('en-IN')}</b><span>With a stored photo</span></div>
          <div className={`ad-stat${rows.length - withPhotoAll ? ' warn' : ''}`}><b>{(rows.length - withPhotoAll).toLocaleString('en-IN')}</b><span>Photo missing (cut from calendar)</span></div>
          <div className="ad-stat"><b>{rmList.length}</b><span>RMs</span></div>
          <div className="ad-stat"><b>{gb(totalSize)}</b><span>Calendar storage</span></div>
        </section>

        {msg && (
          <div className="ad-alert" role="alert">
            <span>{msg}</span>
            <button type="button" className="ad-btn sm" onClick={() => setMsg('')}>Dismiss</button>
          </div>
        )}

        {tab === 'printer' && (
          <section className="ad-card">
            <div className="ad-card-h">
              <div>
                <h2>Download for the printer</h2>
                <p>One zip per RM, foldered RM › City › Name_ARN.jpg. Each RM is a single zip. A ✓ means that zip was already downloaded in this browser.</p>
              </div>
              <div className="ad-count">{doneCount} of {totalParts} calendar zips downloaded</div>
            </div>
            <div className="ad-bar">
              <Search value={rmQ} onChange={setRmQ} placeholder="Find an RM" />
              <div className="ad-seg" role="group" aria-label="Show">
                <button type="button" aria-pressed={!hideDone} onClick={() => setHideDone(false)}>All RMs</button>
                <button type="button" aria-pressed={hideDone} onClick={() => setHideDone(true)}>Still to download</button>
              </div>
              <div className="ad-seg" role="group" aria-label="Design">
                <button type="button" aria-pressed={design === 'new'} onClick={() => setDesign('new')}>New design</button>
                <button type="button" aria-pressed={design === 'old'} onClick={() => setDesign('old')} title="Saved before the design change: no bleed, no crop marks">Old design</button>
              </div>
              <div className="ad-seg" role="group" aria-label="Calendar format">
                <button type="button" aria-pressed={fmt === 'jpg'} onClick={() => setFmt('jpg')}>JPEG</button>
                <button type="button" aria-pressed={fmt === 'tif'} onClick={() => setFmt('tif')} title={`Lossless, 300 ppi. Zips hold up to ${TIFF_ZIP_MAX} calendars each (about 10 MB per file).`}>TIFF</button>
                <button type="button" aria-pressed={fmt === 'pdf'} onClick={() => setFmt('pdf')} title="CMYK (FOGRA39 coated) one-page PDF per calendar at 300 ppi, trim box set to the 4 mm bleed.">PDF · CMYK</button>
              </div>
              <div className="ad-spacer" />
              {done.size > 0 && <button type="button" className="ad-btn sm" onClick={() => confirm('Clear all ✓ download marks in this browser?') && clearDone()}>Clear ✓ marks</button>}
            </div>
            {rows.length === 0 ? <div className="ad-empty">Nothing stored yet.</div> : rmShown.length === 0 ? <div className="ad-empty">{hideDone ? 'All calendar zips downloaded 🎉' : 'No RM matches that search.'}</div> : (
              <div className="ad-tw">
                <table className="ad-t">
                  <thead><tr><th>RM</th><th className="num">Calendars</th><th>Calendar {fmt === 'tif' ? 'TIFF' : fmt === 'pdf' ? 'PDF' : 'JPEG'} zips</th><th className="num">Photos</th><th>Photo zips</th></tr></thead>
                  <tbody>
                    {rmShown.map((rm) => {
                      const list = (byRm.get(rm) ?? []).filter((r) => isNewDesign(r.updated) === (design === 'new'));
                      const wp = list.filter((r) => r.photoKey);
                      const missing = list.length - wp.length;
                      return (
                        <tr key={rm}>
                          <td className="strong">{rm}</td>
                          <td className="num">{list.length}</td>
                          <td><ZipButtons parts={fmt === 'tif' ? chunksOf(list, TIFF_ZIP_MAX) : chunks(list)} kind={`${fmt === 'tif' ? 'tiffs' : fmt === 'pdf' ? 'pdfs' : 'jpegs'}${design === 'old' ? '-old-design' : ''}`} base={slug(rm)} title={`${rm} · calendars`} run={runZip('calendar', fmt)} /></td>
                          <td className="num nowrap">{wp.length}{missing > 0 && <> <span className="ad-pill warn" title="These have no stored photo file">{missing} missing</span></>}</td>
                          <td><ZipButtons parts={chunks(wp)} kind="photos" base={slug(rm)} title={`${rm} · photos`} run={runZip('photo')} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'people' && (
          <section className="ad-card">
            <div className="ad-bar">
              <Search value={q} onChange={setQ} placeholder="Search ARN, name, city, pincode, address" />
              <select className="ad-select" value={rmFilter} onChange={(e) => setRmFilter(e.target.value)} aria-label="RM">
                <option value="">All RMs</option>
                {rmList.map((rm) => <option key={rm} value={rm}>{rm} ({byRm.get(rm)?.length ?? 0})</option>)}
              </select>
              <div className="ad-seg" role="group" aria-label="Portal">
                <button type="button" aria-pressed={portal === ''} onClick={() => setPortal('')}>All logins</button>
                <button type="button" aria-pressed={portal === 'mfd'} onClick={() => setPortal('mfd')}>MFD (ARN) · {inRm.length - empCount}</button>
                <button type="button" aria-pressed={portal === 'employee'} onClick={() => setPortal('employee')}>Employees · {empCount}</button>
              </div>
              <div className="ad-seg" role="group" aria-label="Photo">
                <button type="button" aria-pressed={photoFilter === ''} onClick={() => setPhotoFilter('')}>All</button>
                <button type="button" aria-pressed={photoFilter === 'with'} onClick={() => setPhotoFilter('with')}>With photo</button>
                <button type="button" aria-pressed={photoFilter === 'without'} onClick={() => setPhotoFilter('without')}>Photo missing ({inRm.filter((r) => !r.photoKey && (portal === 'employee' ? isEmployeeId(r.id) : portal === 'mfd' ? !isEmployeeId(r.id) : true)).length})</button>
              </div>
              {filtered && <button type="button" className="ad-link" onClick={() => { setQ(''); setRmFilter(''); setPhotoFilter(''); setPortal(''); }}>Clear filters</button>}
              <div className="ad-spacer" />
              <span className="ad-count">{shown.length.toLocaleString('en-IN')} of {rows.length.toLocaleString('en-IN')}</span>
              <button type="button" className={`ad-btn${bulkOpen ? ' run' : ''}`} onClick={() => setBulkOpen((o) => !o)} disabled={!shown.length} aria-expanded={bulkOpen}>⬇ Download zips {bulkOpen ? '▴' : '▾'}</button>
              <button type="button" className="ad-btn" onClick={exportSheet} disabled={!shown.length} title="Download the rows shown as a spreadsheet (CSV, opens in Excel)">⬇ Export to Excel</button>
            </div>

            {bulkOpen && shown.length > 0 && (
              <div className="ad-bulk">
                <div>
                  <b>Calendar JPEGs ({order.length})</b>
                  <ZipButtons parts={chunks(order)} kind="calendars" base={tag} title="Calendars shown" run={runZip('calendar')} />
                </div>
                <div>
                  <b>Placed photos ({order.filter((r) => r.photoKey).length})</b>
                  <ZipButtons parts={chunks(order.filter((r) => r.photoKey))} kind="photos" base={tag} title="Photos shown" run={runZip('photo')} />
                </div>
                <div>
                  <b>Photos cut from calendars ({order.filter((r) => !r.photoKey).length})</b>
                  <ZipButtons parts={chunks(order.filter((r) => !r.photoKey))} kind="cutouts" base={tag} title="Cut-out photos" run={cutPhotos} />
                  <small>For entries with no stored photo. Each zip includes a tracking sheet.</small>
                </div>
              </div>
            )}

            {shown.length === 0 ? <div className="ad-empty">No distributors match these filters.</div> : (
              <>
                <div className="ad-tw">
                  <table className="ad-t">
                    <thead><tr><th>ARN / employee email</th><th>Name</th><th>RM</th><th>City</th><th>Pincode</th><th>Address</th><th>Last saved</th><th>Calendar</th><th>Photo</th></tr></thead>
                    <tbody>
                      {shown.slice(pg * PAGE, (pg + 1) * PAGE).map((r) => (
                        <tr key={r.key}>
                          <td className="nowrap">{isEmployeeId(r.id) ? <><span className="ad-pill mute">Employee</span> <span title={r.id}>{displayLabel(r.id)}</span></> : <code>{r.id}</code>}</td>
                          <td className="strong">{r.name || <span className="mute">—</span>}</td>
                          <td className="nowrap">{r.rm || <span className="ad-pill mute">Not filed</span>}</td>
                          <td>{r.city || <span className="mute">—</span>}</td>
                          <td className="nowrap">{r.pincode || <span className="mute">—</span>}</td>
                          <td className="addr" title={r.address}>{r.address || '—'}</td>
                          <td className="nowrap mute" title={ist(r.updated)}>{istShort(r.updated)}</td>
                          <td className="nowrap"><button type="button" className="ad-link" onClick={() => void single(r.key)}>Open</button> <span className="mute">{mb(r.size)}</span></td>
                          <td className="nowrap">{r.photoKey ? <button type="button" className="ad-link" onClick={() => void single(r.photoKey)}>Open</button> : <span className="ad-pill warn">Missing</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {pages > 1 && (
                  <div className="ad-pager">
                    <span>Showing {pg * PAGE + 1}–{Math.min((pg + 1) * PAGE, shown.length)} of {shown.length.toLocaleString('en-IN')}</span>
                    <div className="ad-btns">
                      <button type="button" className="ad-btn sm" disabled={pg === 0} onClick={() => setPage(pg - 1)}>← Previous</button>
                      <span style={{ alignSelf: 'center' }}>Page {pg + 1} of {pages}</span>
                      <button type="button" className="ad-btn sm" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>Next →</button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {tab === 'problems' && (
          <section className="ad-card">
            <div className="ad-card-h">
              <div>
                <h2>Save problems</h2>
                <p>Failed or retried saves and calendar-creation errors reported by people&apos;s phones, newest first. A phone with no internet at all can&apos;t send its report.</p>
              </div>
              <button type="button" className="ad-btn sm" onClick={() => void loadLogs()} disabled={logsBusy}>{logsBusy ? 'Loading…' : '↻ Refresh'}</button>
            </div>
            {!logs ? <div className="ad-loading" style={{ minHeight: 160 }}><span className="ad-spin" /> Loading…</div> : logs.length === 0 ? <div className="ad-empty">No problems reported. 🎉</div> : (
              <div className="ad-tw">
                <table className="ad-t">
                  <thead><tr><th>When (IST)</th><th>ARN / employee</th><th>What</th><th>Details</th><th>Device</th></tr></thead>
                  <tbody>
                    {logs.map((l, i) => (
                      <tr key={i} style={{ verticalAlign: 'top' }}>
                        <td className="nowrap mute">{istShort(l.at)}</td>
                        <td className="nowrap"><code>{l.id}</code></td>
                        <td className="nowrap">
                          {l.stage === 'save-failed' ? <span className="ad-pill err">Save failed</span> : l.stage === 'save-recovered' ? <span className="ad-pill ok">Saved after retry</span> : l.stage === 'create-failed' ? <span className="ad-pill err">Could not create</span> : <span className="ad-pill mute">{l.stage}</span>}
                        </td>
                        <td>{[l.detail, l.which && `${l.which}${l.kb ? ` ${l.kb} KB` : ''}`, ...l.reasons].filter(Boolean).join(' · ')}</td>
                        <td className="mute" style={{ fontSize: 12, maxWidth: 360 }}>{l.online ? '' : 'offline · '}{l.connection ? `${l.connection} · ` : ''}{l.ua}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {tab === 'database' && (
          <section className="ad-card">
            <div className="ad-card-h">
              <div>
                <h2>Cloudflare D1 database</h2>
                <p>Copies every entry (same columns as the Excel export) into the D1 database. Safe to run again: it only updates rows that changed.</p>
              </div>
            </div>
            <div className="ad-pad" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <button type="button" className="ad-btn primary" disabled={dbBusy} onClick={async () => {
                setDbBusy(true);
                setDbMsg('');
                try { const r = await fetch('/api/admin/sync-db', { method: 'POST' }); const j = await r.json(); setDbMsg(r.ok ? `✓ Done: ${j.synced} entries in the database.` : `Failed: ${j.error}`); } catch (e) { setDbMsg(`Failed: ${e}`); } finally { setDbBusy(false); }
              }}>{dbBusy ? 'Syncing…' : 'Sync to database'}</button>
              {dbMsg && <span className={`ad-pill ${dbMsg.startsWith('✓') ? 'ok' : 'err'}`} style={{ fontSize: 13, padding: '4px 10px' }}>{dbMsg}</span>}
            </div>
          </section>
        )}
      </main>

      {job && (
        <div className="ad-toast" role="status" aria-live="polite">
          <b>Zipping {job.title}</b>
          <div className="bar"><i style={{ width: `${job.total ? (job.done / job.total) * 100 : 0}%` }} /></div>
          <small>{job.done} of {job.total} files · keep this tab open</small>
        </div>
      )}
    </div>
  );
}
