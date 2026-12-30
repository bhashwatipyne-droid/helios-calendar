'use client';

import { useCallback, useRef, useState } from 'react';
import { drawCalendar, loadImage } from '@/lib/calendar';
import { canvasToJpeg, saveBlob } from '@/lib/export';
import { NEW_DESIGN_AT } from '@/lib/design';
import { backupKeyOf } from '@/lib/folders';
import { photoFromOldCalendar } from '@/lib/rescue';
import type { AdminRow } from '../../api/admin/list/route';
import { jpegToTiff, sign } from '../zips';
import ManualEntries from './ManualEntries';
import NewFront from './NewFront';
import Remap from './Remap';
import '../admin.css';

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
  const [allRows, setAllRows] = useState<AdminRow[]>([]);
  const [who, setWho] = useState('');
  const [todoOld, setTodoOld] = useState<AdminRow[]>([]);
  const [doneOld, setDoneOld] = useState(0);
  const [preview, setPreview] = useState<{ row: AdminRow; url: string; blob?: Blob; error?: string }[]>([]);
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
    setAllRows(j.rows);
    const withPhoto = j.rows.filter((x) => x.photoKey);
    const pending = withPhoto.filter((x) => Date.parse(x.updated) < NEW_DESIGN_AT);
    setTodo(pending);
    setTodoOld(j.rows.filter((x) => !x.photoKey && Date.parse(x.updated) < NEW_DESIGN_AT));
    setDoneOld(0);
    setPreview([]);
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


  /** Cuts the photo out of an old-design calendar and sets it on the new artwork. Returns the new JPEG. */
  const rebuildFromOld = async (oldBlob: Blob): Promise<Blob> => {
    const photo = await photoFromOldCalendar(oldBlob);
    const canvas = await drawCalendar(photo);
    const jpeg = await canvasToJpeg(canvas);
    canvas.width = canvas.height = 0;
    if (jpeg.size < 200_000) throw new Error(`calendar looks too small (${jpeg.size} bytes)`);
    return jpeg;
  };

  /** Test run: rebuilds a few in the browser only. Nothing is saved or changed. */
  const previewOld = async (n: number) => {
    setRunning(true);
    setNote('');
    setPreview([]);
    try {
      const rows = todoOld.slice(0, n);
      const signed = await sign(rows.map((r) => r.key));
      for (const row of rows) {
        const url = signed.find((u) => u.key === row.key)?.url ?? '';
        try {
          const res = await fetch(url);
          if (!res.ok) throw new Error(`calendar HTTP ${res.status}`);
          const out = await rebuildFromOld(await res.blob());
          setPreview((p) => [...p, { row, url: URL.createObjectURL(out), blob: out }]);
        } catch (e) {
          setPreview((p) => [...p, { row, url: '', error: e instanceof Error ? e.message : 'failed' }]);
        }
      }
    } catch (e) {
      setNote(`Preview failed: ${e instanceof Error ? e.message : e}`);
    }
    setRunning(false);
  };

  /** Real run for calendars with no stored photo: backs up each old calendar, then saves the rebuilt one over it. */
  const runOld = async (rows: AdminRow[]) => {
    if (!rows.length) return;
    stop.current = false;
    setRunning(true);
    setNote('');
    try {
      for (let i = 0; i < rows.length && !stop.current; i += 10) {
        const batch = rows.slice(i, i + 10);
        const [signed, putRes] = await Promise.all([
          sign(batch.map((b) => b.key)),
          fetch('/api/admin/rebuild-urls', { method: 'POST', headers: { 'x-rebuild-token': token.trim() }, body: JSON.stringify({ keys: batch.flatMap((b) => [b.key, backupKeyOf(b.key)]) }) }),
        ]);
        if (!putRes.ok) {
          setNote(putRes.status === 401 ? 'That token is wrong.' : putRes.status === 403 ? 'Rebuilding is switched off on the server (REBUILD_TOKEN is not set).' : `Could not get upload links (HTTP ${putRes.status}).`);
          break;
        }
        const putMap = new Map(((await putRes.json()) as { urls: { key: string; url: string }[] }).urls.map((u) => [u.key, u.url]));
        const getMap = new Map(signed.map((u) => [u.key, u.url]));
        const queue = [...batch];
        const worker = async () => {
          for (let row = queue.shift(); row && !stop.current; row = queue.shift()) {
            let why = 'no link';
            for (let t = 0; t < TRIES && why; t++) {
              try {
                const res = await fetch(getMap.get(row.key) ?? '');
                if (!res.ok) throw new Error(`calendar HTTP ${res.status}`);
                const oldBlob = await res.blob();
                const out = await rebuildFromOld(oldBlob);
                why = await put(putMap.get(backupKeyOf(row.key)) ?? '', oldBlob); // keep the old one first
                if (!why) why = await put(putMap.get(row.key) ?? '', out);
              } catch (e) {
                why = e instanceof Error ? e.message : 'failed';
                if (why.startsWith('older layout')) break; // retrying can't help
              }
            }
            if (why) setFails((f) => [...f, { id: row.id, why }]);
            else setDoneOld((d) => d + 1);
          }
        };
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      }
    } catch (e) {
      setNote(`Stopped: ${e instanceof Error ? e.message : e}`);
    }
    setRunning(false);
    try {
      await fetch('/api/admin/sync-db', { method: 'POST' });
    } catch {
      /* run "Sync to database" in /admin/ops by hand */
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

        {allRows.length > 0 && <Remap rows={allRows} token={token} running={running} setRunning={setRunning} />}
        {allRows.length > 0 && <NewFront rows={allRows} token={token} running={running} setRunning={setRunning} />}

        <ManualEntries token={token} running={running} setRunning={setRunning} />

        {allRows.length > 0 && (
          <section className="ad-card">
            <div className="ad-card-h">
              <div>
                <h2>Rebuild just one person</h2>
                <p>Search by name, email or ARN. Their stored photo is placed on the current artwork and saved over their calendar. Nobody else is touched.</p>
              </div>
            </div>
            <div className="ad-pad" style={{ display: 'grid', gap: 8 }}>
              <input className="ad-select" placeholder="e.g. namrata" value={who} onChange={(e) => setWho(e.target.value)} aria-label="Find a person" style={{ minWidth: 260 }} />
              {who.trim().length >= 3 && !allRows.some((r) => `${r.id} ${r.key}`.toLowerCase().includes(who.trim().toLowerCase().replace('@', '_at_'))) && <span>No one matches that. Try just the first name.</span>}
              {who.trim().length >= 3 &&
                allRows
                  .filter((r) => `${r.id} ${r.key}`.toLowerCase().includes(who.trim().toLowerCase().replace('@', '_at_')))
                  .slice(0, 8)
                  .map((r) => (
                    <div key={r.key} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ flex: 1, minWidth: 220 }}>{r.id}{r.photoKey ? '' : ' (no stored photo, cannot rebuild)'}</span>
                      <button type="button" className="ad-btn primary" disabled={running || !token.trim() || !r.photoKey} onClick={() => void run([r])}>Rebuild this one</button>
                    </div>
                  ))}
            </div>
          </section>
        )}


        {todo && todo.length > 0 && (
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


        {todo && todo.length > 0 && (
          <section className="ad-card">
            <div className="ad-card-h">
              <div>
                <h2>Calendars with no stored photo ({todoOld.length.toLocaleString('en-IN')} on the old design)</h2>
                <p>
                  The photo is taken back out of the old calendar pixel for pixel and set on the new design. The new frame&apos;s opening is exactly the size of the old one, so nothing is resized,
                  stretched or softened; only the thin edge that sat under the old frame is filled in from the photo next to it.
                  The old calendar is copied to a backup folder before it is replaced.
                </p>
              </div>
            </div>
            <div className="ad-pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="ad-btn" disabled={running || !todoOld.length} onClick={() => void previewOld(2)}>Preview 2 (saves nothing)</button>
              <button type="button" className="ad-btn primary" disabled={running || !token.trim() || !todoOld.length} onClick={() => void runOld(todoOld)}>Rebuild all {Math.max(todoOld.length - doneOld, 0).toLocaleString('en-IN')} (backs up the old ones)</button>
              <span className="ad-count" style={{ alignSelf: 'center' }}>{doneOld} rebuilt this run</span>
            </div>
            {preview.length > 0 && (
              <div className="ad-pad" style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
                {preview.map((p) => (
                  <div key={p.row.key} style={{ display: 'flex', gap: 12 }}>
                    <figure style={{ margin: 0 }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/api/admin/thumb?k=${encodeURIComponent(p.row.key)}&v=${encodeURIComponent(p.row.updated)}`} alt="Before" style={{ width: 240, border: '1px solid #E6E2DA' }} />
                      <figcaption>Before · {p.row.name || p.row.id}</figcaption>
                    </figure>
                    <figure style={{ margin: 0 }}>
                      {p.url ? (
                        <>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={p.url} alt="After" style={{ width: 240, border: '1px solid #E6E2DA' }} />
                          <figcaption>After · <a href={p.url} target="_blank" rel="noreferrer">open full size</a> · <a href={p.url} download={`preview_${p.row.id}.jpg`}>JPEG</a> · <a href="#tiff" onClick={(e) => { e.preventDefault(); if (p.blob) void jpegToTiff(p.blob).then((t) => saveBlob(new Blob([t as BlobPart], { type: 'image/tiff' }), `preview_${p.row.id}.tif`)); }}>TIFF</a></figcaption>
                        </>
                      ) : (
                        <figcaption>Could not rebuild: {p.error}</figcaption>
                      )}
                    </figure>
                  </div>
                ))}
              </div>
            )}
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
