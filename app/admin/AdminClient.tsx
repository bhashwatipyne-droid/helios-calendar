'use client';
import { cityName } from '@/lib/city';
import { copyNo } from '@/lib/folders';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { saveBlob } from '@/lib/export';
import { displayLabel, isEmployeeId } from '@/lib/auth';
import { isNewDesign } from '@/lib/design';
import type { AdminRow } from '../api/admin/list/route';
import { isCleared, isDiscrepancy, isHidden } from '@/lib/hidden';
import { TIFF_ZIP_MAX, UNFILED, canPickFolder, canSaveFile, jpegToCmykPdf, jpegToTiff, pickFolder, pickZipFile, saveOneZip, saveToFolder, pdfName, ist, sign, tifName, type Format, zipFiles, zipPath } from './zips';
import './admin.css';

/** Design-team view: two lists only. (Printer downloads, save problems and the database sync live at /admin/ops.) */
type Tab = 'photos' | 'new' | 'emp' | 'unhidden' | 'unmapped' | 'hidden';
type Portal = '' | 'mfd' | 'employee';
type Job = { title: string; done: number; total: number };

const GRID = 24;
const ROWS = 50;
const BIG_ZIP = 300; // files; above this the browser may run out of memory, so ask first
const slug = (t: string) => t.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fileName = (r: AdminRow) => `${slug(r.name || 'photo')}_${r.id}.jpg`;

export default function AdminClient() {
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [cleared, setCleared] = useState<AdminRow[]>([]); // unhidden after the client's OK: own tab, own download
  const [hidden, setHidden] = useState<AdminRow[]>([]); // view-only: never part of a download
  const [unmapped, setUnmapped] = useState<AdminRow[]>([]); // ARNs not in the BDM sheet: own tab, own download
  const [year, setYear] = useState(0);
  const [msg, setMsg] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [tab, setTab] = useState<Tab>('new');
  const [q, setQ] = useState('');
  const [rm, setRm] = useState('');
  const [city, setCity] = useState('');
  const [portal, setPortal] = useState<Portal>('');
  const format = 'pdf' as Format; // calendars download as CMYK PDF only
  const [shownCount, setShownCount] = useState(0);
  const sentinel = useRef<HTMLDivElement | null>(null);
  const [topH, setTopH] = useState(0); // header height, so the toolbar can stick right under it
  const topRef = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const ro = new ResizeObserver(() => setTopH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [urls, setUrls] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setState('loading');
    setUrls({});
    const r = await fetch('/api/admin/list');
    if (!r.ok) {
      setMsg((await r.json().catch(() => ({}))).error ?? 'Could not load the list.');
      return setState('error');
    }
    const d = (await r.json()) as { year: number; rows: AdminRow[] };
    // ARNs that aren't in the BDM sheet (own tab) and the ids in lib/hidden are left out of the other tabs' lists, counts and downloads.
    const all = d.rows.map((r) => ({ ...r, city: cityName(r.city, r.pincode) }));
    setRows(all.filter((r) => r.rm !== 'Unmapped' && !isHidden(r.id) && !isCleared(r.id)));
    setUnmapped(all.filter((r) => r.rm === 'Unmapped' && !isHidden(r.id) && !isCleared(r.id)));
    setCleared(all.filter((r) => isCleared(r.id)));
    setHidden(all.filter((r) => isDiscrepancy(r.id)));
    setYear(d.year);
    setState('ready');
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const withPhoto = useMemo(() => rows.filter((r) => r.photoKey), [rows]);
  const newDesign = useMemo(() => rows.filter((r) => isNewDesign(r.updated)), [rows]);
  const employees = useMemo(() => rows.filter((r) => isEmployeeId(r.id)), [rows]);
  const base = tab === 'hidden' ? hidden : tab === 'unhidden' ? cleared : tab === 'unmapped' ? unmapped : tab === 'photos' ? withPhoto : tab === 'new' ? newDesign : employees;

  const rmList = useMemo(() => [...new Set(base.map((r) => r.rm || UNFILED))].sort((a, b) => (a === UNFILED ? 1 : b === UNFILED ? -1 : a.localeCompare(b))), [base]);
  const cityList = useMemo(() => [...new Set(base.filter((r) => !rm || (r.rm || UNFILED) === rm).map((r) => r.city).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [base, rm]);
  const needle = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      base.filter(
        (r) =>
          (!rm || (r.rm || UNFILED) === rm) &&
          (!city || r.city === city) &&
          (portal === 'employee' ? isEmployeeId(r.id) : portal === 'mfd' ? !isEmployeeId(r.id) : true) &&
          (!needle || `${displayLabel(r.id)} ${r.id} ${r.name} ${r.city} ${r.pincode} ${r.address}`.toLowerCase().includes(needle)),
      ),
    [base, rm, city, portal, needle],
  );
  const size = tab === 'photos' ? GRID : ROWS;
  const visible = Math.max(shownCount, size);
  const pageRows = shown.slice(0, visible);
  const more = visible < shown.length;
  const filtered = !!(needle || rm || city || portal);
  useEffect(() => setShownCount(0), [tab, q, rm, city, portal]);
  useEffect(() => {
    setRm('');
  }, [tab]);
  useEffect(() => setCity(''), [tab, rm]);

  // Infinite scroll: reveal the next batch when the bottom marker nears the screen.
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return;
    const io = new IntersectionObserver(
      (e) => e[0].isIntersecting && setShownCount((n) => Math.max(n, size) + size),
      { rootMargin: '800px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [more, size, visible, state, tab]);

  // Photo previews: sign only the photos on the page being looked at.
  const need = tab === 'photos' ? pageRows.map((r) => r.photoKey).filter((k) => !urls[k]) : [];
  const needKey = need.join('|');
  useEffect(() => {
    if (!needKey) return;
    let off = false;
    sign(needKey.split('|'))
      .then((list) => !off && setUrls((u) => ({ ...u, ...Object.fromEntries(list.map((x) => [x.key, x.url])) })))
      .catch(() => !off && setMsg('Could not load the photo previews. Try Refresh.'));
    return () => {
      off = true;
    };
  }, [needKey]);

  async function open(key: string) {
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
  async function saveOne(key: string, name: string, as: Format = 'jpg') {
    try {
      const [u] = await sign([key]);
      const res = await fetch(u.url);
      if (!res.ok) throw new Error('get');
      if (as === 'tif') {
        setMsg('Making the TIFF…');
        saveBlob(new Blob([(await jpegToTiff(await res.blob())) as BlobPart], { type: 'image/tiff' }), tifName(name));
        setMsg('');
      } else if (as === 'pdf') saveBlob(new Blob([await jpegToCmykPdf(new Uint8Array(await res.arrayBuffer())) as BlobPart], { type: 'application/pdf' }), pdfName(name));
      else saveBlob(await res.blob(), name);
    } catch {
      setMsg('Could not download that file. Please retry.');
    }
  }

  const tag = `${portal === 'employee' ? 'employees-' : portal === 'mfd' ? 'mfd-' : ''}${rm ? `${slug(rm)}-` : ''}${city ? `${slug(city)}-` : ''}${needle ? 'search-' : ''}${filtered ? '' : 'all-'}`;
  const sorted = useMemo(() => [...shown].sort((a, b) => (a.rm || UNFILED).localeCompare(b.rm || UNFILED) || a.city.localeCompare(b.city) || a.id.localeCompare(b.id)), [shown]);

  async function run(title: string, count: number, build: (onProgress: (n: number) => void) => Promise<Blob>, name: string) {
    if (job) return;
    if (count > BIG_ZIP && !confirm(`This zip has ${count.toLocaleString('en-IN')} files. Very large zips can fail in the browser. Narrow it by city first if it does.\n\nContinue?`)) return;
    setJob({ title, done: 0, total: count });
    setMsg('');
    try {
      saveBlob(await build((done) => setJob((j) => (j ? { ...j, done } : j))), name);
    } catch (e) {
      setMsg(`Download failed${e instanceof Error && e.message !== 'sign' ? ` at ${e.message}` : ''}. Please retry.`);
    } finally {
      setJob(null);
    }
  }
  /** Saves every shown file straight into a folder the user picks (City/file), no zip, no size limit. Re-running on the same folder skips what is already there. */
  async function saveAllToFolder() {
    if (job) return;
    const fmt: Format = tab === 'photos' ? 'jpg' : format;
    let root;
    try { root = await pickFolder(); } catch { return; }
    const entries = sorted.map((r) => { const key = tab === 'photos' ? r.photoKey : r.key; return { key, path: zipPath(r, key) }; });
    setJob({ title: 'folder', done: 0, total: entries.length });
    setMsg('');
    try {
      const { skipped } = await saveToFolder(root, entries, (done) => setJob((j) => (j ? { ...j, done } : j)), fmt);
      setMsg(`Saved ${entries.length - skipped} files into the folder${skipped ? ` (${skipped} were already there)` : ''}.`);
    } catch (e) {
      setMsg(`Stopped${e instanceof Error ? ` at ${e.message}` : ''}. Press the button again and pick the same folder; finished files are skipped.`);
    } finally {
      setJob(null);
    }
  }
  /** Everything into ONE zip written straight to disk (ZIP64), so no 60-file limit. */
  async function saveAllOneZip() {
    if (job) return;
    const fmt: Format = tab === 'photos' ? 'jpg' : format;
    const kind = tab === 'photos' ? 'photos' : tab === 'new' ? 'calendars-new-design' : tab === 'unhidden' ? 'calendars-unhidden' : tab === 'unmapped' ? 'calendars-unmapped' : 'calendars-employees';
    let handle;
    try { handle = await pickZipFile(`helios-${year}-${kind}${fmt === 'tif' ? '-tiff' : fmt === 'pdf' ? '-pdf' : ''}-${tag}${new Date().toISOString().slice(0, 10)}.zip`); } catch { return; }
    const entries = sorted.map((r) => { const key = tab === 'photos' ? r.photoKey : r.key; return { key, path: zipPath(r, key) }; });
    setJob({ title: 'zip', done: 0, total: entries.length });
    setMsg('');
    try {
      await saveOneZip(handle, entries, (done) => setJob((j) => (j ? { ...j, done } : j)), fmt);
      setMsg(`Saved one zip with ${entries.length} files.`);
    } catch (e) {
      setMsg(`Stopped${e instanceof Error ? ` at ${e.message}` : ''}. The zip is incomplete; run it again.`);
    } finally {
      setJob(null);
    }
  }
  const downloadAll = () => {
    const fmt: Format = tab === 'photos' ? 'jpg' : format;
    const tif = fmt === 'tif';
    if (tif && shown.length > TIFF_ZIP_MAX) { setMsg(`A TIFF zip can hold up to ${TIFF_ZIP_MAX} calendars at a time (each is about 10 MB). Use “Save all as one zip” (Chrome) for everything at once, or narrow it with the City filter.`); return; }
    const kind = tab === 'photos' ? 'photos' : tab === 'new' ? 'calendars-new-design' : tab === 'unhidden' ? 'calendars-unhidden' : tab === 'unmapped' ? 'calendars-unmapped' : 'calendars-employees';
    const entries = sorted.map((r) => { const key = tab === 'photos' ? r.photoKey : r.key; return { key, path: zipPath(r, key) }; });
    void run(tab === 'photos' ? 'photos' : 'calendars', entries.length, (p) => zipFiles(entries, p, fmt), `helios-${year}-${kind}${tif ? '-tiff' : fmt === 'pdf' ? '-pdf' : ''}-${tag}${new Date().toISOString().slice(0, 10)}.zip`);
  };

  // ---------- Render ----------
  if (state === 'loading') return <div className="ad"><div className="ad-loading"><span className="ad-spin" /> Loading…</div></div>;
  if (state === 'error')
    return (
      <div className="ad">
        <main className="ad-main"><div className="ad-alert" role="alert">{msg}<button type="button" className="ad-btn sm" onClick={() => void load()}>Retry</button></div></main>
      </div>
    );

  const who = (r: AdminRow) => (isEmployeeId(r.id) ? <span title={r.id}>{displayLabel(r.id)}</span> : <code>{r.id}</code>);
  const noun = tab === 'photos' ? 'photos' : 'calendars';

  return (
    <div className="ad">
      <header className="ad-top" ref={topRef}>
        <div className="ad-top-in">
          <div className="ad-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Helios" />
            <h1>{year} calendars</h1>
            <div className="ad-spacer" />
            <button type="button" className="ad-btn sm" onClick={() => void load()} disabled={!!job} title="Reload from storage">↻ Refresh</button>
          </div>
          <nav className="ad-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'new'} className="ad-tab" onClick={() => setTab('new')}>Calendars · new design<span className="ct">{newDesign.length}</span></button>
            <button type="button" role="tab" aria-selected={tab === 'emp'} className="ad-tab" onClick={() => setTab('emp')}>Employees<span className="ct">{employees.length}</span></button>
            <button type="button" role="tab" aria-selected={tab === 'unmapped'} className="ad-tab" onClick={() => setTab('unmapped')}>Unmapped<span className="ct">{unmapped.length}</span></button>
            <button type="button" role="tab" aria-selected={tab === 'unhidden'} className="ad-tab" onClick={() => setTab('unhidden')}>Unhidden calendars<span className="ct">{cleared.length}</span></button>
            <button type="button" role="tab" aria-selected={tab === 'hidden'} className="ad-tab" onClick={() => setTab('hidden')}>Hidden calendars<span className="ct">{hidden.length}</span></button>
          </nav>
        </div>
      </header>

      <main className="ad-main">
        {msg && (
          <div className="ad-alert" role="alert"><span>{msg}</span><button type="button" className="ad-btn sm" onClick={() => setMsg('')}>Dismiss</button></div>
        )}

        <section className="ad-card">
          <div className="ad-card-h">
            <div>
              <h2>{tab === 'hidden' ? 'Hidden calendars' : tab === 'unhidden' ? 'Unhidden calendars' : tab === 'unmapped' ? 'Unmapped calendars' : tab === 'photos' ? 'Photos users placed in their calendar' : tab === 'new' ? 'Finished calendars on the new design' : 'Employee calendars'}</h2>
              <p>{tab === 'hidden' ? 'Entries held back for a discrepancy. They are left out of the other tabs and their downloads. View only.' : tab === 'unhidden' ? 'Held back earlier and since cleared by the client for printing. Kept out of the other tabs, so download them from here.' : tab === 'unmapped' ? 'ARNs that are not in the mapping sheet, so they have no RM or city. Kept out of the other tabs, so download them from here.' : tab === 'photos' ? 'The photo each person uploaded and positioned. Click a photo to open it full size.' : tab === 'emp' ? 'Everyone who logged in as an employee, newest design or not. Filter, open or download them here like any other calendar; the download follows the same folders (one Employees folder).' : 'New design, 2195 × 2795 with 4 mm bleed and crop marks. Click one to open it full size. Use the City filter to download in smaller zips.'}</p>
            </div>
          </div>

          <div className="ad-sticky" style={{ top: topH }}>
            <div className="ad-bar ad-filters">
              <Search value={q} onChange={setQ} placeholder="Search name, ARN, city or pincode" />
              <select className="ad-select" value={city} onChange={(e) => setCity(e.target.value)} aria-label="City">
                <option value="">All cities</option>
                {cityList.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <div className="ad-seg" role="group" aria-label="Login">
                <button type="button" aria-pressed={portal === ''} onClick={() => setPortal('')}>Everyone</button>
                <button type="button" aria-pressed={portal === 'mfd'} onClick={() => setPortal('mfd')}>Distributors</button>
                <button type="button" aria-pressed={portal === 'employee'} onClick={() => setPortal('employee')}>Employees</button>
              </div>
            </div>
            <div className="ad-bar ad-actions">
              <span className="ad-count"><b>{shown.length.toLocaleString('en-IN')}</b> {noun}</span>
              {filtered && <button type="button" className="ad-link" onClick={() => { setQ(''); setRm(''); setCity(''); setPortal(''); }}>Clear filters</button>}
              <div className="ad-spacer" />
              {tab !== 'hidden' && <button type="button" className="ad-btn primary" disabled={!shown.length || !!job} onClick={canSaveFile() ? () => void saveAllOneZip() : downloadAll} title={canSaveFile() ? 'One zip with everything, written straight to disk (no 60-file limit).' : undefined}>⬇ Download all {shown.length.toLocaleString('en-IN')} ({tab !== 'photos' && format === 'tif' ? 'TIFF zip' : tab !== 'photos' && format === 'pdf' ? 'CMYK PDF zip' : 'zip'})</button>}
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="ad-empty">{filtered ? `No ${noun} match these filters.` : `No ${noun} yet.`}</div>
          ) : tab === 'photos' ? (
            <div className="ad-grid">
              {pageRows.map((r) => (
                <figure key={r.key} className="ad-ph">
                  {urls[r.photoKey] ? (
                    <a href={urls[r.photoKey]} target="_blank" rel="noreferrer" className="img" title="Open full size">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={urls[r.photoKey]} alt={`Photo of ${r.name || r.id}`} loading="lazy" />
                    </a>
                  ) : <div className="img"><span className="ad-spin" /></div>}
                  <figcaption>
                    <b>{r.name || '—'}{copyNo(r.key) ? ` (copy ${copyNo(r.key)})` : ''}</b>
                    <span>{who(r)}</span>
                    <span className="mute">{[r.rm || UNFILED, r.city].filter(Boolean).join(' · ')}</span>
                    <button type="button" className="ad-link" onClick={() => void saveOne(r.photoKey, fileName(r))}>Download</button>
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <div className="ad-grid thumbs">
              {pageRows.map((r) => (
                <figure key={r.key} className="ad-ph">
                  <button type="button" className="img" title="Open full size" onClick={() => void open(r.key)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={`/api/admin/thumb?k=${encodeURIComponent(r.key)}&v=${encodeURIComponent(r.updated)}`} alt={`Calendar of ${r.name || r.id}`} loading="lazy" />
                  </button>
                  <figcaption>
                    <b>{r.name || '—'}{copyNo(r.key) ? ` (copy ${copyNo(r.key)})` : ''}</b>
                    <span>{who(r)}</span>
                    <span><span className="mute">RM: </span>{r.rm || UNFILED}</span>
                    {r.pincode && <span><span className="mute">Pin: </span>{r.pincode}</span>}
                    <span><span className="mute">Requested: </span>{r.requested ? new Date(r.requested).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : 'not recorded'}</span>
                    {(r.address || r.city) && (
                      <details className="addr">
                        <summary>Address</summary>
                        {r.address && <span>{r.address}</span>}
                        {r.city && <span className="mute">{r.city}</span>}
                      </details>
                    )}
                    <span className="acts">
                      <button type="button" className="ad-link" onClick={() => void open(r.key)}>Open</button>
                      {tab !== 'hidden' && (
                        <>
                          <span className="mute"> · </span>
                          <button type="button" className="ad-link" onClick={() => void saveOne(r.key, r.key.split('/').pop() ?? `${r.id}.jpg`, format)}>Download{format === 'tif' ? ' TIFF' : format === 'pdf' ? ' PDF' : ''}</button>
                        </>
                      )}
                    </span>
                    {tab !== 'hidden' && r.older?.map((o) => (
                      <span key={o.key} className="acts">
                        <button type="button" className="ad-link" title={`Another stored copy, saved ${ist(o.updated)}`} onClick={() => void saveOne(o.key, `${r.id}_older_${o.updated.slice(0, 10)}.jpg`, format)}>Older copy ({new Date(o.updated).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })})</button>
                      </span>
                    ))}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}

          {shown.length > 0 && (
            <div className="ad-pager" ref={sentinel}>
              <span>{more ? `Showing ${visible.toLocaleString('en-IN')} of ${shown.length.toLocaleString('en-IN')} · scroll for more` : `All ${shown.length.toLocaleString('en-IN')} shown`}</span>
            </div>
          )}
        </section>
      </main>

      {job && (
        <div className="ad-toast" role="status" aria-live="polite">
          <b>Preparing {job.title}</b>
          <div className="bar"><i style={{ width: `${job.total ? (job.done / job.total) * 100 : 0}%` }} /></div>
          <small>{job.done} of {job.total} files · keep this tab open, the download starts when it finishes</small>
        </div>
      )}
    </div>
  );
}

function Search({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="ad-search">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
      {value && <button type="button" className="clr" onClick={() => onChange('')} aria-label="Clear search">✕</button>}
    </div>
  );
}
