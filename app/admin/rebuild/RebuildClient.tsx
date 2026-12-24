'use client';

import { useCallback, useRef, useState } from 'react';
import { drawCalendar, loadImage } from '@/lib/calendar';
import { canvasToJpeg } from '@/lib/export';
import type { AdminRow } from '../../api/admin/list/route';
import { sign } from '../zips';
import '../admin.css';

/** Calendars saved before this moment have the old artwork (no bleed, no crop marks). Anything saved after it is already new. */
const NEW_DESIGN_AT = Date.parse('2026-12-24T09:30:00Z');
const CONCURRENCY = 2;
const TRIES = 3;

type Fail = { id: string; why: string };

/** Puts the blob at a presigned URL. Returns '' on success, else why not. */
async function put(url: string, blob: Blob): Promise<string> {
  try {
    const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
    return r.ok ? '' : `R2 PUT HTTP ${r.status}`;
  } catch (e) {
    return e instanceof Error ? e.message : 'network error';
  }
}

export default function RebuildClient() {
  const [token, setToken] = useState('');
  const [todo, setTodo] = useState<AdminRow[] | null>(null);
  const [totals, setTotals] = useState({ withPhoto: 0, noPhoto: 0, already: 0 });
  const [done, setDone] = useState(0);
  const [fails, setFails] = useState<Fail[]>([]);
  const [running, setRunning] = useState(false);
  const [note, setNote] = useState('');
  const [sample, setSample] = useState<AdminRow[]>([]);
  const stop = useRef(false);
  const t0 = useRef(0);

  const load = useCallback(async () => {
    setNote('Reading the list…');
    const r = await fetch('/api/admin/list');
    const j = (await r.json()) as { rows?: AdminRow[]; error?: string };
    if (!j.rows) return setNote(`Could not read the list: ${j.error ?? r.status}`);
    const withPhoto = j.rows.filter((x) => x.photoKey);
    const pending = withPhoto.filter((x) => Date.parse(x.updated) < NEW_DESIGN_AT);
    setTodo(pending);
    setTotals({ withPhoto: withPhoto.length, noPhoto: j.rows.length - withPhoto.length, already: withPhoto.length - pending.length });
    setDone(0);
    setFails([]);
    setSample([]);
    setNote('');
  }, []);

  /** Rebuilds one calendar from its stored photo, exactly as the calendar page does for a user. '' on success, else why not. */
  const rebuildOne = async (row: AdminRow, urls: { photo: string; put: string }): Promise<string> => {
    const res = await fetch(urls.photo);
    if (!res.ok) return `photo HTTP ${res.status}`;
    const objectUrl = URL.createObjectURL(await res.blob());
    try {
      const img = await loadImage(objectUrl);
      if (!img || img.naturalWidth < 300) return 'photo could not be read';
      const canvas = await drawCalendar(img);
      const jpeg = await canvasToJpeg(canvas);
      canvas.width = canvas.height = 0; // free the 24 MB bitmap now
      if (jpeg.size < 200_000) return `calendar looks too small (${jpeg.size} bytes)`;
      return await put(urls.put, jpeg);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const run = async (rows: AdminRow[]) => {
    if (!rows.length) return;
    stop.current = false;
    setRunning(true);
    t0.current = Date.now();
    setNote('');
    const finished: AdminRow[] = [];
    try {
      for (let i = 0; i < rows.length && !stop.current; i += 20) {
        const batch = rows.slice(i, i + 20);
        const [signed, putRes] = await Promise.all([
          sign(batch.map((b) => b.photoKey)),
          fetch('/api/admin/rebuild-urls', { method: 'POST', headers: { 'x-rebuild-token': token.trim() }, body: JSON.stringify({ keys: batch.map((b) => b.key) }) }),
        ]);
        if (!putRes.ok) {
          setNote(putRes.status === 401 ? 'That token is wrong.' : putRes.status === 403 ? 'Rebuilding is switched off on the server (REBUILD_TOKEN is not set).' : `Could not get upload links (HTTP ${putRes.status}).`);
          break;
        }
        const getMap = new Map(signed.map((u) => [u.key, u.url]));
        const putMap = new Map(((await putRes.json()) as { urls: { key: string; url: string }[] }).urls.map((u) => [u.key, u.url]));
        const queue = [...batch];
        const worker = async () => {
          for (let row = queue.shift(); row && !stop.current; row = queue.shift()) {
            const urls = { photo: getMap.get(row.photoKey) ?? '', put: putMap.get(row.key) ?? '' };
            let why = 'no link';
            if (urls.photo && urls.put) {
              for (let t = 0; t < TRIES && why; t++) {
                why = await rebuildOne(row, urls).catch((e) => (e instanceof Error ? e.message : 'failed'));
              }
            }
            if (why) setFails((f) => [...f, { id: row.id, why }]);
            else {
              finished.push(row);
              setDone((d) => d + 1);
            }
          }
        };
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      }
    } catch (e) {
      setNote(`Stopped: ${e instanceof Error ? e.message : e}`);
    }
    setSample(finished.slice(0, 4));
    setRunning(false);
    if (finished.length) {
      try {
        const r = await fetch('/api/admin/sync-db', { method: 'POST' }); // refresh the database rows (sizes and save times)
        setNote((n) => n || (r.ok ? 'Database refreshed.' : 'Calendars are rebuilt, but the database refresh failed. Run "Sync to database" in /admin/ops.'));
      } catch {
        /* the calendars themselves are safe; the sync can be run by hand */
      }
    }
  };

  const left = todo ? todo.length - done - fails.length : 0;
  const mins = done > 2 ? Math.max(1, Math.round(((Date.now() - t0.current) / done) * left / 60000)) : null;

  return (
    <div className="ad">
      <header className="ad-top">
        <div className="ad-top-in" style={{ paddingBottom: 14 }}>
          <div className="ad-brand"><h1>Rebuild calendars on the new design</h1></div>
        </div>
      </header>
      <main className="ad-main">
        <section className="ad-card">
          <div className="ad-card-h">
            <div>
              <h2>How this works</h2>
              <p>
                Takes each person&apos;s stored photo, places it on the new artwork (with bleed and crop marks) exactly as the calendar page does, and saves it over their old calendar.
                Keep this tab open and in front until it finishes; it can be stopped and resumed, and calendars already rebuilt are skipped.
              </p>
            </div>
          </div>
          <div className="ad-pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <input className="ad-select" type="password" placeholder="Rebuild token" value={token} onChange={(e) => setToken(e.target.value)} aria-label="Rebuild token" style={{ minWidth: 260 }} autoComplete="off" />
            <button type="button" className="ad-btn" onClick={() => void load()} disabled={running}>{todo ? '↻ Re-read the list' : 'Read the list'}</button>
          </div>
        </section>

        {note && <div className="ad-alert" role="status"><span>{note}</span></div>}

        {todo && (
          <section className="ad-card">
            <div className="ad-pad">
              <div className="ad-stats">
                <div className="ad-stat"><b>{todo.length.toLocaleString('en-IN')}</b><span>still on the old design</span></div>
                <div className="ad-stat"><b>{totals.already.toLocaleString('en-IN')}</b><span>already on the new design</span></div>
                <div className="ad-stat"><b>{totals.noPhoto.toLocaleString('en-IN')}</b><span>no stored photo (left as they are)</span></div>
                <div className="ad-stat"><b>{done.toLocaleString('en-IN')}</b><span>rebuilt this run{running && mins ? ` · about ${mins} min left` : ''}</span></div>
                <div className={`ad-stat${fails.length ? ' warn' : ''}`}><b>{fails.length}</b><span>failed</span></div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                <button type="button" className="ad-btn" disabled={running || !token.trim() || !left} onClick={() => void run(todo.slice(done + fails.length, done + fails.length + 3))}>Try 3 first</button>
                <button type="button" className="ad-btn primary" disabled={running || !token.trim() || !left} onClick={() => void run(todo.slice(done + fails.length))}>Rebuild all remaining ({left.toLocaleString('en-IN')})</button>
                {running && <button type="button" className="ad-btn" onClick={() => { stop.current = true; }}>Stop</button>}
              </div>
            </div>
          </section>
        )}

        {sample.length > 0 && (
          <section className="ad-card">
            <div className="ad-card-h"><div><h2>Latest rebuilt</h2><p>Straight from storage, so this is what the design team will download.</p></div></div>
            <div className="ad-pad" style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              {sample.map((r) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={r.key} src={`/api/admin/thumb?k=${encodeURIComponent(r.key)}&v=${Date.now()}`} alt={r.id} style={{ width: 200, aspectRatio: '2101 / 2701', objectFit: 'cover', border: '1px solid #E6E2DA' }} />
              ))}
            </div>
          </section>
        )}

        {fails.length > 0 && (
          <section className="ad-card">
            <div className="ad-card-h"><div><h2>Failed ({fails.length})</h2><p>Press &quot;Re-read the list&quot; and run again to retry these.</p></div></div>
            <div className="ad-pad"><ul style={{ margin: 0, paddingLeft: 18 }}>{fails.slice(0, 100).map((f) => <li key={f.id}>{f.id} — {f.why}</li>)}</ul></div>
          </section>
        )}
      </main>
    </div>
  );
}
