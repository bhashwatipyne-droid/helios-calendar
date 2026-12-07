'use client';

import { useCallback, useEffect, useState } from 'react';
import { zipSync } from 'fflate';
import { saveBlob } from '@/lib/export';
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

  async function zipBatch(keys: string[], label: string) {
    setBusy(label);
    setMsg('');
    try {
      const files: Record<string, Uint8Array> = {};
      for (const { key, url } of await sign(keys)) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(key);
        files[key.replace(/^(calendars|photos)\/\d+\//, '')] = new Uint8Array(await res.arrayBuffer()); // keeps the RM/city/pincode folders inside the zip
      }
      const zipped = zipSync(files, { level: 0 }); // JPEGs are already compressed
      saveBlob(new Blob([zipped as BlobPart], { type: 'application/zip' }), `helios-${label.startsWith('photos') ? '' : 'jpegs-'}${year}-${label}.zip`);
    } catch (e) {
      setMsg(`Download failed${e instanceof Error && e.message !== 'sign' ? ` at ${e.message}` : ''}. Check the bucket's CORS allows GET, then retry.`);
    } finally {
      setBusy('');
    }
  }

  const rmList = Array.from(new Set(rows.map((r) => r.rm || UNFILED))).sort((a, b) => (a === UNFILED ? 1 : b === UNFILED ? -1 : a.localeCompare(b)));
  const inRm = rmFilter ? rows.filter((r) => (r.rm || UNFILED) === rmFilter) : rows;
  const needle = q.trim().toLowerCase();
  const shown = inRm.filter((r) => `${r.id} ${r.name} ${r.city} ${r.pincode}`.toLowerCase().includes(needle));
  const batches = Array.from({ length: Math.ceil(inRm.length / BATCH) }, (_, i) => inRm.slice(i * BATCH, (i + 1) * BATCH));
  const withPhoto = inRm.filter((r) => r.photoKey);
  const photoBatches = Array.from({ length: Math.ceil(withPhoto.length / BATCH) }, (_, i) => withPhoto.slice(i * BATCH, (i + 1) * BATCH));
  const rmTag = rmFilter ? rmFilter.replace(/[^A-Za-z0-9]+/g, '-') + '-' : '';
  const totalMb = rows.reduce((s, r) => s + r.size, 0);

  const wrap: React.CSSProperties = { maxWidth: 880, margin: '0 auto', padding: '24px 16px', fontFamily: 'Poppins, system-ui, sans-serif' };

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
      <label style={{ display: 'block', marginBottom: 8 }}>
        RM folder:{' '}
        <select value={rmFilter} onChange={(e) => setRmFilter(e.target.value)} style={{ padding: 8 }}>
          <option value="">All RMs ({rows.length})</option>
          {rmList.map((rm) => (
            <option key={rm} value={rm}>{rm} ({rows.filter((r) => (r.rm || UNFILED) === rm).length})</option>
          ))}
        </select>
      </label>
      {batches.length === 0 && <p>Nothing stored yet.</p>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {batches.map((b, i) => {
          const label = `${rmTag}part${i + 1}of${batches.length}`;
          return (
            <button key={label} className="btn" type="button" disabled={!!busy} onClick={() => zipBatch(b.map((r) => r.key), label)}>
              {busy === label ? 'Zipping…' : `JPEGs ${i * BATCH + 1}–${i * BATCH + b.length} (zip)`}
            </button>
          );
        })}
      </div>
      {photoBatches.length > 0 && (
        <>
          <h2>Photos for the design team</h2>
          <p style={{ marginTop: 0 }}>{withPhoto.length} of {inRm.length} calendars have a photo stored (the photo as placed in the calendar, cropped 4:3).</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            {photoBatches.map((b, i) => {
              const label = `photos-${rmTag}part${i + 1}of${photoBatches.length}`;
              return (
                <button key={label} className="btn" type="button" disabled={!!busy} onClick={() => zipBatch(b.map((r) => r.photoKey), label)}>
                  {busy === label ? 'Zipping…' : `Photos ${i * BATCH + 1}–${i * BATCH + b.length} (zip)`}
                </button>
              );
            })}
          </div>
        </>
      )}
      {msg && <p role="alert">{msg}</p>}

      <h2>All distributors</h2>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ARN / name / city / pincode" style={{ padding: 10, width: '100%', maxWidth: 320, marginBottom: 8 }} />
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ textAlign: 'left' }}>
              <th>ARN / employee</th><th>Name</th><th>RM</th><th>City</th><th>Pincode</th><th>Last saved</th><th>JPEG</th><th>Photo</th>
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
                <td>{r.updated ? new Date(r.updated).toLocaleString('en-IN') : '—'}</td>
                <td><button type="button" className="linkbtn" onClick={() => single(r.key)}>Open ({mb(r.size)})</button></td>
                <td>{r.photoKey ? <button type="button" className="linkbtn" onClick={() => single(r.photoKey)}>Open</button> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
