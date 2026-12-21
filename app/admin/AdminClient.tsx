'use client';

import { useCallback, useEffect, useState } from 'react';
import { zipSync } from 'fflate';
import { saveBlob } from '@/lib/export';
import { HOLE, PAGE_H, PAGE_W } from '@/lib/calendar';
import type { AdminRow } from '../api/admin/list/route';

const BATCH = 50;
const UNFILED = 'Not filed yet (old files)';
const mb = (n: number) => `${(n / 1048576).toFixed(1)} MB`;

export default function AdminClient() {
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [rows, setRows] = useState<AdminRow[]>([]);
  const [year, setYear] = useState(0);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [q, setQ] = useState('');
  const [rmFilter, setRmFilter] = useState('');
  const [photoFilter, setPhotoFilter] = useState<'' | 'with' | 'without'>('');
  type LogRow = { at: string; id: string; stage: string; detail: string; which: string; kb: number; reasons: string[]; online: boolean; connection: string; ua: string };
  const [logs, setLogs] = useState<LogRow[] | null>(null);
  const [logsBusy, setLogsBusy] = useState(false);
  const [dbMsg, setDbMsg] = useState('');
  async function loadLogs() {
    setLogsBusy(true);
    try {
      const r = await fetch('/api/admin/logs');
      setLogs(r.ok ? ((await r.json()) as { logs: LogRow[] }).logs : []);
    } finally {
      setLogsBusy(false);
    }
  }

  const load = useCallback(async () => {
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

  async function sign(keys: string[]) {
    const r = await fetch('/api/admin/sign', { method: 'POST', body: JSON.stringify({ keys }) });
    if (!r.ok) throw new Error('sign');
    return ((await r.json()) as { urls: { key: string; url: string }[] }).urls;
  }

  async function single(key: string) {
    const [u] = await sign([key]);
    window.open(u.url, '_blank');
  }

  /** Zips the given files. `path` is where each one sits inside the zip: RM / City / Name_ARN.jpg. */
  async function zipBatch(entries: { key: string; path: string }[], label: string, fileName: string) {
    setBusy(label);
    setMsg('');
    try {
      const pathOf = new Map(entries.map((e) => [e.key, e.path]));
      const files: Record<string, Uint8Array> = {};
      for (const { key, url } of await sign(entries.map((e) => e.key))) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(key);
        files[pathOf.get(key) ?? key] = new Uint8Array(await res.arrayBuffer());
      }
      const zipped = zipSync(files, { level: 0 }); // JPEGs are already compressed
      saveBlob(new Blob([zipped as BlobPart], { type: 'application/zip' }), fileName);
    } catch (e) {
      setMsg(`Download failed${e instanceof Error && e.message !== 'sign' ? ` at ${e.message}` : ''}. Check the bucket's CORS allows GET, then retry.`);
    } finally {
      setBusy('');
    }
  }

  /**
   * Older entries have no separate photo file, so cut the photo out of the saved calendar: the photo slot of the calendar, trimmed a few px
   * so the rounded frame corners don't show. Each zip also holds _photo-tracking.csv saying which file belongs to which distributor.
   */
  async function cutPhotos(part: AdminRow[], label: string, fileName: string) {
    setBusy(label);
    setMsg('');
    const INSET = 6;
    const cell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    try {
      const urls = new Map((await sign(part.map((r) => r.key))).map((u) => [u.key, u.url]));
      const files: Record<string, Uint8Array> = {};
      const sheet: string[][] = [['Photo file (in this zip)', 'ARN / employee', 'Dealer name', 'RM', 'City', 'Pincode', 'Address', 'Calendar saved (IST)', 'Cut from calendar file', 'Status']];
      const base = (r: AdminRow) => r.key.split('/').pop() ?? r.id;
      const one = async (r: AdminRow) => {
        const row = [zipPath(r, r.key), r.id, r.name, r.rm, r.city, r.pincode, r.address, r.updated ? new Date(r.updated).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) : '', base(r)];
        try {
          const res = await fetch(urls.get(r.key) ?? '');
          if (!res.ok) throw new Error(`download ${res.status}`);
          const bmp = await createImageBitmap(await res.blob());
          if (bmp.width !== PAGE_W || bmp.height !== PAGE_H) {
            const dims = `${bmp.width}x${bmp.height}`;
            bmp.close();
            sheet.push([...row, `Skipped: calendar is ${dims}, an older layout, needs a manual crop`]);
            return;
          }
          const c = document.createElement('canvas');
          c.width = HOLE.w - 2 * INSET;
          c.height = HOLE.h - 2 * INSET;
          c.getContext('2d')?.drawImage(bmp, HOLE.x + INSET, HOLE.y + INSET, c.width, c.height, 0, 0, c.width, c.height);
          bmp.close();
          const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', 0.95));
          if (!blob) throw new Error('encode');
          files[zipPath(r, r.key)] = new Uint8Array(await blob.arrayBuffer());
          sheet.push([...row, 'Cut']);
        } catch (e) {
          sheet.push([...row, `Failed: ${e instanceof Error ? e.message : 'error'}`]);
        }
      };
      for (let i = 0; i < part.length; i += 4) await Promise.all(part.slice(i, i + 4).map(one)); // a few at a time keeps phones and laptops comfortable
      sheet.sort((a, b) => a[0].localeCompare(b[0]));
      files['_photo-tracking.csv'] = new TextEncoder().encode('\uFEFF' + sheet.map((l) => l.map(cell).join(',')).join('\r\n'));
      saveBlob(new Blob([zipSync(files, { level: 0 }) as BlobPart], { type: 'application/zip' }), fileName);
    } catch (e) {
      setMsg(`Could not cut the photos${e instanceof Error ? ` (${e.message})` : ''}. Please retry.`);
    } finally {
      setBusy('');
    }
  }

  const rmList = Array.from(new Set(rows.map((r) => r.rm || UNFILED))).sort((a, b) => (a === UNFILED ? 1 : b === UNFILED ? -1 : a.localeCompare(b)));
  const inRm = rmFilter ? rows.filter((r) => (r.rm || UNFILED) === rmFilter) : rows;
  const needle = q.trim().toLowerCase();
  const shown = inRm.filter((r) => (photoFilter === 'with' ? !!r.photoKey : photoFilter === 'without' ? !r.photoKey : true) && `${r.id} ${r.name} ${r.city} ${r.pincode} ${r.address}`.toLowerCase().includes(needle));
  const noPhotoCount = inRm.filter((r) => !r.photoKey).length;
  /** Downloads the rows currently shown (after the RM filter and search) as a CSV that opens in Excel. */
  function exportSheet() {
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const head = ['ARN / employee', 'Dealer name', 'RM', 'City', 'Pincode', 'Address', 'Last saved (IST)', 'Photo stored', 'Calendar size (KB)', 'Photo file (name in the zips)', 'Photo source'];
    const lines = shown.map((r) => [
      r.id, r.name, r.rm, r.city, r.pincode, r.address,
      r.updated ? new Date(r.updated).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }) : '',
      r.photoKey ? 'Yes' : 'No', Math.round(r.size / 1024),
      zipPath(r, r.photoKey || r.key), r.photoKey ? 'Stored photo' : 'Cut from calendar',
    ]);
    const csv = '\uFEFF' + [head, ...lines].map((l) => l.map(esc).join(',')).join('\r\n');
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `helios-${year}-distributors${rmFilter ? `-${slug(rmFilter)}` : ''}${photoFilter === 'without' ? '-no-photo' : photoFilter === 'with' ? '-with-photo' : ''}-${new Date().toISOString().slice(0, 10)}.csv`);
  }
  const slug = (t: string) => t.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const zipPath = (r: AdminRow, key: string) => `${r.rm || UNFILED}/${r.city ? `${r.city}/` : ''}${key.split('/').pop()}`;
  const byRm = new Map<string, AdminRow[]>();
  for (const r of rows) byRm.set(r.rm || UNFILED, [...(byRm.get(r.rm || UNFILED) ?? []), r]);
  const chunks = <T,>(list: T[]) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH));
  const totalMb = rows.reduce((s, r) => s + r.size, 0);

  const wrap: React.CSSProperties = { maxWidth: 1400, margin: '0 auto', padding: '24px 16px', fontFamily: 'Poppins, system-ui, sans-serif' };

  if (state === 'loading') return <main style={wrap}>Loading…</main>;

  if (state === 'error') return <main style={wrap}><h1>Admin</h1><p role="alert">{msg}</p></main>;

  return (
    <main style={wrap}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
        <h1>Helios {year} calendars</h1>
      </div>
      <p>
        {rows.length} calendars · {mb(totalMb)} stored
      </p>

      <h2>Download for the printer</h2>
      <p style={{ marginTop: 0 }}>One zip per RM. Inside: RM folder, then city folders, then the files named Name_ARN. RMs with more than {BATCH} files are split into parts.</p>
      {rows.length === 0 && <p>Nothing stored yet.</p>}
      {msg && <p role="alert">{msg}</p>}
      <div style={{ overflowX: 'auto', marginBottom: 16 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left' }}>
              <th>RM</th><th>Calendars</th><th>JPEG zips</th><th>Photos</th><th>Photo zips</th>
            </tr>
          </thead>
          <tbody>
            {rmList.map((rm) => {
              const list = byRm.get(rm) ?? [];
              const withPhoto = list.filter((r) => r.photoKey);
              const sorted = (l: AdminRow[]) => [...l].sort((a, b) => a.city.localeCompare(b.city) || a.id.localeCompare(b.id));
              const zipButtons = (kind: 'jpegs' | 'photos', l: AdminRow[]) => {
                const parts = chunks(sorted(l));
                if (parts.length === 0) return '—';
                return (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {parts.map((part, i) => {
                      const label = `${kind}-${rm}-${i}`;
                      const name = `helios-${year}-${slug(rm)}${parts.length > 1 ? `-part${i + 1}of${parts.length}` : ''}-${kind}.zip`;
                      return (
                        <button key={label} className="btn" type="button" disabled={!!busy} onClick={() => zipBatch(part.map((r) => { const key = kind === 'jpegs' ? r.key : r.photoKey; return { key, path: zipPath(r, key) }; }), label, name)}>
                          {busy === label ? 'Zipping…' : parts.length > 1 ? `Part ${i + 1} (${part.length})` : `Download (${part.length})`}
                        </button>
                      );
                    })}
                  </div>
                );
              };
              return (
                <tr key={rm} style={{ borderTop: '1px solid #ddd' }}>
                  <td>{rm}</td>
                  <td>{list.length}</td>
                  <td>{zipButtons('jpegs', list)}</td>
                  <td>{withPhoto.length}</td>
                  <td>{zipButtons('photos', withPhoto)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h2>All distributors</h2>
      <label style={{ display: 'block', marginBottom: 8 }}>
        RM:{' '}
        <select value={rmFilter} onChange={(e) => setRmFilter(e.target.value)} style={{ padding: 8 }}>
          <option value="">All RMs ({rows.length})</option>
          {rmList.map((rm) => (
            <option key={rm} value={rm}>{rm} ({byRm.get(rm)?.length ?? 0})</option>
          ))}
        </select>
      </label>
      <label style={{ display: 'block', marginBottom: 8 }}>
        Photo:{' '}
        <select value={photoFilter} onChange={(e) => setPhotoFilter(e.target.value as '' | 'with' | 'without')} style={{ padding: 8 }}>
          <option value="">All</option>
          <option value="with">With photo</option>
          <option value="without">Without photo ({noPhotoCount})</option>
        </select>
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginBottom: 8 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ARN / name / city / pincode / address" style={{ padding: 10, width: '100%', maxWidth: 320 }} />
        <button type="button" className="btn" onClick={exportSheet} disabled={!shown.length} title="Download the rows shown below as a spreadsheet (CSV, opens in Excel)">
          ⬇ Export to Excel ({shown.length})
        </button>
      </div>

      {(() => {
        // Zips of exactly the rows shown above (follows the RM, photo and search filters). Parts of {BATCH} files keep each zip small enough for a browser.
        const tag = `${photoFilter === 'without' ? 'no-photo' : photoFilter === 'with' ? 'with-photo' : 'all'}${rmFilter ? `-${slug(rmFilter)}` : ''}`;
        const order = [...shown].sort((x, y) => (x.rm || UNFILED).localeCompare(y.rm || UNFILED) || x.city.localeCompare(y.city) || x.id.localeCompare(y.id));
        const group = (kind: 'calendars' | 'photos' | 'cutouts') => {
          const list = kind === 'calendars' ? order : kind === 'photos' ? order.filter((r) => r.photoKey) : order.filter((r) => !r.photoKey);
          const parts = chunks(list);
          if (!parts.length) return null;
          return (
            <div style={{ marginBottom: 8 }}>
              <strong>{kind === 'calendars' ? 'Calendar JPEGs' : kind === 'photos' ? 'Placed photos' : 'Photos cut out of the calendars (no photo file stored) + tracking sheet'} ({list.length}):</strong>{' '}
              <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', verticalAlign: 'middle' }}>
                {parts.map((part, i) => {
                  const label = `shown-${kind}-${i}`;
                  const name = `helios-${year}-${tag}-${kind}${parts.length > 1 ? `-part${i + 1}of${parts.length}` : ''}.zip`;
                  return (
                    <button key={label} className="btn" type="button" disabled={!!busy} onClick={() => (kind === 'cutouts' ? cutPhotos(part, label, name) : zipBatch(part.map((r) => { const key = kind === 'calendars' ? r.key : r.photoKey; return { key, path: zipPath(r, key) }; }), label, name))}>
                      {busy === label ? 'Zipping…' : parts.length > 1 ? `Part ${i + 1} (${part.length})` : `Download (${part.length})`}
                    </button>
                  );
                })}
              </span>
            </div>
          );
        };
        return shown.length ? <div style={{ margin: '8px 0 12px' }}>{group('calendars')}{group('photos')}{group('cutouts')}</div> : null;
      })()}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left' }}>
              <th>ARN / employee</th><th>Name</th><th>RM</th><th>City</th><th>Pincode</th><th>Address</th><th>Last saved</th><th>JPEG</th><th>Photo</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key} style={{ borderTop: '1px solid #ddd' }}>
                <td>{r.id}</td>
                <td>{r.name || '—'}</td>
                <td>{r.rm || '—'}</td>
                <td>{r.city || '—'}</td>
                <td>{r.pincode || '—'}</td>
                <td style={{ minWidth: 260 }}>{r.address || '—'}</td>
                <td>{r.updated ? new Date(r.updated).toLocaleString('en-IN') : '—'}</td>
                <td><button type="button" className="linkbtn" onClick={() => single(r.key)}>Open ({mb(r.size)})</button></td>
                <td>{r.photoKey ? <button type="button" className="linkbtn" onClick={() => single(r.photoKey)}>Open</button> : <span style={{ color: '#b45309', fontWeight: 600 }}>Missing</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>Database</h2>
      <p style={{ marginTop: 0 }}>Copies every entry (same columns as the Excel) into the Cloudflare D1 database. Safe to run again; it updates rows that changed.</p>
      <button type="button" className="btn" disabled={dbMsg === 'Syncing…'} onClick={async () => {
        setDbMsg('Syncing…');
        try { const r = await fetch('/api/admin/sync-db', { method: 'POST' }); const j = await r.json(); setDbMsg(r.ok ? `Done: ${j.synced} entries in the database.` : `Failed: ${j.error}`); } catch (e) { setDbMsg(`Failed: ${e}`); }
      }}>Sync to database</button> {dbMsg && <span>{dbMsg}</span>}

      <h2>Save problems</h2>
      <p style={{ marginTop: 0 }}>Failed or retried saves and calendar-creation errors reported by people&apos;s phones (newest first). If a phone has no internet at all, its report can&apos;t be sent.</p>
      <button type="button" className="btn" onClick={loadLogs} disabled={logsBusy}>{logsBusy ? 'Loading…' : logs ? 'Refresh' : 'Show save problems'}</button>
      {logs && (logs.length === 0 ? <p>No problems reported yet.</p> : (
        <div style={{ overflowX: 'auto', marginTop: 8 }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr style={{ textAlign: 'left' }}><th>When</th><th>ARN / employee</th><th>What</th><th>Details</th><th>Device</th></tr></thead>
            <tbody>
              {logs.map((l, i) => (
                <tr key={i} style={{ borderTop: '1px solid #ddd', verticalAlign: 'top' }}>
                  <td>{new Date(l.at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}</td>
                  <td>{l.id}</td>
                  <td>{l.stage === 'save-failed' ? 'Save failed' : l.stage === 'save-recovered' ? 'Saved after retry' : l.stage === 'create-failed' ? 'Could not create' : l.stage}</td>
                  <td>{[l.detail, l.which && `${l.which}${l.kb ? ` ${l.kb} KB` : ''}`, ...l.reasons].filter(Boolean).join(' · ')}</td>
                  <td style={{ fontSize: 12 }}>{l.online ? '' : 'offline · '}{l.connection ? `${l.connection} · ` : ''}{l.ua}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </main>
  );
}
