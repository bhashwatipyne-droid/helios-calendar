'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { saveBlob } from '@/lib/export';
import { displayLabel, isEmployeeId } from '@/lib/auth';
import type { AdminRow } from '../api/admin/list/route';
import { UNFILED, cutPhotosZip, sign, zipFiles, zipPath } from './zips';
import './admin.css';

/** Design-team view: two lists only. (Printer downloads, save problems and the database sync live at /admin/ops.) */
type Tab = 'photos' | 'nophoto';
type Portal = '' | 'mfd' | 'employee';
type Job = { title: string; done: number; total: number };

const GRID = 24;
const ROWS = 50;
const BIG_ZIP = 300; // files; above this the browser may run out of memory, so ask first
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;
const istShort = (iso: string) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) : '—');
const slug = (t: string) => t.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
const fileName = (r: AdminRow) => `${slug(r.name || 'photo')}_${r.id}.jpg`;

export default function AdminClient() {
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [year, setYear] = useState(0);
  const [msg, setMsg] = useState('');
  const [job, setJob] = useState<Job | null>(null);
  const [tab, setTab] = useState<Tab>('photos');
  const [q, setQ] = useState('');
  const [rm, setRm] = useState('');
  const [portal, setPortal] = useState<Portal>('');
  const [page, setPage] = useState(0);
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
    setRows(d.rows);
    setYear(d.year);
    setState('ready');
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const withPhoto = useMemo(() => rows.filter((r) => r.photoKey), [rows]);
  const noPhoto = useMemo(() => rows.filter((r) => !r.photoKey), [rows]);
  const base = tab === 'photos' ? withPhoto : noPhoto;

  const rmList = useMemo(() => [...new Set(base.map((r) => r.rm || UNFILED))].sort((a, b) => (a === UNFILED ? 1 : b === UNFILED ? -1 : a.localeCompare(b))), [base]);
  const needle = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      base.filter(
        (r) =>
          (!rm || (r.rm || UNFILED) === rm) &&
          (portal === 'employee' ? isEmployeeId(r.id) : portal === 'mfd' ? !isEmployeeId(r.id) : true) &&
          (!needle || `${displayLabel(r.id)} ${r.id} ${r.name} ${r.city} ${r.pincode} ${r.address}`.toLowerCase().includes(needle)),
      ),
    [base, rm, portal, needle],
  );
  const size = tab === 'photos' ? GRID : ROWS;
  const pages = Math.max(1, Math.ceil(shown.length / size));
  const pg = Math.min(page, pages - 1);
  const pageRows = shown.slice(pg * size, (pg + 1) * size);
  const filtered = !!(needle || rm || portal);
  useEffect(() => setPage(0), [tab, q, rm, portal]);
  useEffect(() => {
    setRm('');
  }, [tab]);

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
  async function saveOne(key: string, name: string) {
    try {
      const [u] = await sign([key]);
      const res = await fetch(u.url);
      if (!res.ok) throw new Error('get');
      saveBlob(await res.blob(), name);
    } catch {
      setMsg('Could not download that file. Please retry.');
    }
  }

  const tag = `${portal === 'employee' ? 'employees-' : portal === 'mfd' ? 'mfd-' : ''}${rm ? `${slug(rm)}-` : ''}${needle ? 'search-' : ''}${filtered ? '' : 'all-'}`;
  const sorted = useMemo(() => [...shown].sort((a, b) => (a.rm || UNFILED).localeCompare(b.rm || UNFILED) || a.city.localeCompare(b.city) || a.id.localeCompare(b.id)), [shown]);

  async function run(title: string, count: number, build: (onProgress: (n: number) => void) => Promise<Blob>, name: string) {
    if (job) return;
    if (count > BIG_ZIP && !confirm(`This zip has ${count.toLocaleString('en-IN')} files. Very large zips can fail in the browser. Narrow it by RM first if it does.\n\nContinue?`)) return;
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
  const downloadAll = () => {
    const kind = tab === 'photos' ? 'photos' : 'calendars-no-photo';
    const entries = sorted.map((r) => { const key = tab === 'photos' ? r.photoKey : r.key; return { key, path: zipPath(r, key) }; });
    void run(tab === 'photos' ? 'photos' : 'calendars', entries.length, (p) => zipFiles(entries, p), `helios-${year}-${kind}-${tag}${new Date().toISOString().slice(0, 10)}.zip`);
  };
  const downloadCutouts = () => void run('photos cut from calendars', sorted.length, (p) => cutPhotosZip(sorted, p), `helios-${year}-photos-cut-from-calendars-${tag}${new Date().toISOString().slice(0, 10)}.zip`);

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
      <header className="ad-top">
        <div className="ad-top-in">
          <div className="ad-brand">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="Helios" />
            <h1>{year} calendars</h1>
            <div className="ad-spacer" />
            <button type="button" className="ad-btn sm" onClick={() => void load()} disabled={!!job} title="Reload from storage">↻ Refresh</button>
          </div>
          <nav className="ad-tabs" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'photos'} className="ad-tab" onClick={() => setTab('photos')}>Users&apos; photos<span className="ct">{withPhoto.length}</span></button>
            <button type="button" role="tab" aria-selected={tab === 'nophoto'} className="ad-tab" onClick={() => setTab('nophoto')}>Calendars without a photo file<span className="ct">{noPhoto.length}</span></button>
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
              <h2>{tab === 'photos' ? 'Photos users placed in their calendar' : 'Calendars of users whose photo file was not saved'}</h2>
              <p>{tab === 'photos' ? 'The photo each person uploaded and positioned. Click a photo to open it full size.' : 'These calendars were saved without a separate photo file. The person’s photo is inside the calendar image.'}</p>
            </div>
          </div>

          <div className="ad-bar">
            <Search value={q} onChange={setQ} placeholder="Search name, ARN, city, pincode" />
            <select className="ad-select" value={rm} onChange={(e) => setRm(e.target.value)} aria-label="RM">
              <option value="">All RMs</option>
              {rmList.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <div className="ad-seg" role="group" aria-label="Login">
              <button type="button" aria-pressed={portal === ''} onClick={() => setPortal('')}>Everyone</button>
              <button type="button" aria-pressed={portal === 'mfd'} onClick={() => setPortal('mfd')}>Distributors</button>
              <button type="button" aria-pressed={portal === 'employee'} onClick={() => setPortal('employee')}>Employees</button>
            </div>
            {filtered && <button type="button" className="ad-link" onClick={() => { setQ(''); setRm(''); setPortal(''); }}>Clear filters</button>}
            <div className="ad-spacer" />
            <span className="ad-count">{shown.length.toLocaleString('en-IN')} {noun}</span>
            <button type="button" className="ad-btn primary" disabled={!shown.length || !!job} onClick={downloadAll}>⬇ Download all {shown.length.toLocaleString('en-IN')} (zip)</button>
            {tab === 'nophoto' && <button type="button" className="ad-btn" disabled={!shown.length || !!job} onClick={downloadCutouts} title="Cuts each person's photo out of their calendar. Includes a sheet saying whose photo is whose.">⬇ Photos cut out of these calendars</button>}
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
                    <b>{r.name || '—'}</b>
                    <span>{who(r)}</span>
                    <span className="mute">{[r.rm || UNFILED, r.city].filter(Boolean).join(' · ')}</span>
                    <button type="button" className="ad-link" onClick={() => void saveOne(r.photoKey, fileName(r))}>Download</button>
                  </figcaption>
                </figure>
              ))}
            </div>
          ) : (
            <div className="ad-tw">
              <table className="ad-t">
                <thead><tr><th>Name</th><th>ARN / employee</th><th>RM</th><th>City</th><th>Last saved</th><th>Calendar</th></tr></thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r.key}>
                      <td className="strong">{r.name || <span className="mute">—</span>}</td>
                      <td className="nowrap">{who(r)}</td>
                      <td className="nowrap">{r.rm || <span className="ad-pill mute">Not filed</span>}</td>
                      <td>{r.city || <span className="mute">—</span>}</td>
                      <td className="nowrap mute">{istShort(r.updated)}</td>
                      <td className="nowrap">
                        <button type="button" className="ad-link" onClick={() => void open(r.key)}>Open</button>
                        <span className="mute"> · </span>
                        <button type="button" className="ad-link" onClick={() => void saveOne(r.key, r.key.split('/').pop() ?? `${r.id}.jpg`)}>Download</button>
                        <span className="mute"> · {mb(r.size)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {pages > 1 && (
            <div className="ad-pager">
              <span>Showing {pg * size + 1}–{Math.min((pg + 1) * size, shown.length)} of {shown.length.toLocaleString('en-IN')}</span>
              <div className="ad-btns">
                <button type="button" className="ad-btn sm" disabled={pg === 0} onClick={() => setPage(pg - 1)}>← Previous</button>
                <span style={{ alignSelf: 'center' }}>Page {pg + 1} of {pages}</span>
                <button type="button" className="ad-btn sm" disabled={pg >= pages - 1} onClick={() => setPage(pg + 1)}>Next →</button>
              </div>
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
