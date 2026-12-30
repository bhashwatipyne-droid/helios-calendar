'use client';

import { useMemo, useRef, useState } from 'react';
import type { AdminRow } from '../../api/admin/list/route';
import { calendarKey } from '@/lib/folders';

const AT_ONCE = 6;
const TRIES = 4;

/** Moves calendars into the folders the current BDM mapping gives. The server does the work; this only goes down the list. */
export default function Remap({ rows, token, running, setRunning }: { rows: AdminRow[]; token: string; running: boolean; setRunning: (v: boolean) => void }) {
  const [moved, setMoved] = useState<{ id: string; to: string }[]>([]);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [fails, setFails] = useState<{ id: string; why: string }[]>([]);
  const [note, setNote] = useState('');
  const stop = useRef(false);
  const misfiled = useMemo(() => rows.filter((r) => r.key !== calendarKey(r.id) || r.older?.length), [rows]);
  const left = misfiled.filter((r) => !done.has(r.id));

  const run = async (want = Infinity) => {
    stop.current = false;
    setRunning(true);
    setNote('');
    setFails([]);
    const queue = left.slice(0, want);
    const worker = async () => {
      while (!stop.current) {
        const row = queue.shift();
        if (!row) return;
        let why = '';
        for (let t = 0; t < TRIES; t++) {
          if (t) await new Promise((r) => setTimeout(r, 1500 * 2 ** t));
          try {
            const keys = [row.key, ...(row.older ?? []).map((o) => o.key)];
            const res = await fetch('/api/admin/remap', { method: 'POST', headers: { 'x-rebuild-token': token.trim() }, body: JSON.stringify({ keys }) });
            if (res.status === 401 || res.status === 403) {
              stop.current = true;
              setNote(res.status === 401 ? 'That token is wrong.' : 'Rebuilding is switched off on the server.');
              return;
            }
            const j = (await res.json().catch(() => ({}))) as { result?: string; to?: string; error?: string };
            if (!j.result) { why = j.error ?? `HTTP ${res.status}`; continue; }
            why = '';
            setDone((s) => new Set(s).add(row.id));
            if (j.result === 'moved') setMoved((m) => [...m, { id: row.id, to: j.to ?? '' }]);
            break;
          } catch (e) {
            why = e instanceof Error ? e.message : 'network error';
          }
        }
        if (why) setFails((f) => [...f, { id: row.id, why }]);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    setRunning(false);
  };

  return (
    <section className="ad-card">
      <div className="ad-card-h">
        <div>
          <h2>Move calendars to their new RM folders</h2>
          <p>
            Uses the latest BDM mapping. Each file moves to its new RM, city and pincode folder, and the database row moves with it. The old file is kept in a backup folder.
            Keep this tab open until it finishes. If it stops, reload the page and press the button again.
          </p>
        </div>
      </div>
      <div className="ad-pad">
        <div className="ad-stats">
          <div className="ad-stat"><b>{left.length.toLocaleString('en-IN')}</b><span>left to move</span></div>
          <div className="ad-stat"><b>{moved.length.toLocaleString('en-IN')}</b><span>moved</span></div>
          <div className={`ad-stat${fails.length ? ' warn' : ''}`}><b>{fails.length}</b><span>failed</span></div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
          <button type="button" className="ad-btn" disabled={running || !token.trim() || !left.length} onClick={() => void run(3)}>Try 3 first</button>
          <button type="button" className="ad-btn primary" disabled={running || !token.trim() || !left.length} onClick={() => void run()}>Move all ({left.length.toLocaleString('en-IN')})</button>
          {running && <button type="button" className="ad-btn" onClick={() => { stop.current = true; }}>Stop</button>}
        </div>
        {note && <p role="status" style={{ marginTop: 10 }}>{note}</p>}
        {fails.length > 0 && <ul style={{ margin: '10px 0 0', paddingLeft: 18 }}>{fails.slice(0, 100).map((f) => <li key={f.id}>{f.id}: {f.why}</li>)}</ul>}
        {moved.length > 0 && <ul style={{ margin: '10px 0 0', paddingLeft: 18, fontSize: 13 }}>{moved.slice(-5).map((m) => <li key={m.id}>{m.id} → {m.to.split('/').slice(2, -1).join(' / ')}</li>)}</ul>}
      </div>
    </section>
  );
}
