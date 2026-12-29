'use client';

import { useRef, useState } from 'react';
import type { AdminRow } from '../../api/admin/list/route';

const AT_ONCE = 6;
const TRIES = 4;
type Fail = { id: string; why: string };

/** Moves every saved calendar to the current front. The server does the work; this only goes down the list. */
export default function NewFront({ rows, token, running, setRunning }: { rows: AdminRow[]; token: string; running: boolean; setRunning: (v: boolean) => void }) {
  const [settled, setSettled] = useState<Set<string>>(new Set());
  const [rebuilt, setRebuilt] = useState(0);
  const [already, setAlready] = useState(0);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [fails, setFails] = useState<Fail[]>([]);
  const [sample, setSample] = useState<AdminRow[]>([]);
  const [note, setNote] = useState('');
  const [eta, setEta] = useState('');
  const stop = useRef(false);
  const left = rows.filter((r) => !settled.has(r.key));

  /** `want`: stop once this many have actually been rebuilt (for the small trial). */
  const run = async (want = Infinity) => {
    stop.current = false;
    setRunning(true);
    setNote('');
    setFails([]);
    // Oldest saves first: anything saved today is probably on the new front already.
    const queue = [...left].sort((a, b) => Date.parse(a.updated) - Date.parse(b.updated));
    const total = queue.length;
    const t0 = Date.now();
    let made = 0, started = 0, n = 0;
    const worker = async () => {
      while (!stop.current && started < want) {
        const row = queue.shift();
        if (!row) return;
        started++;
        let why = '';
        for (let t = 0; t < TRIES; t++) {
          if (t) await new Promise((r) => setTimeout(r, 1500 * 2 ** t));
          try {
            const res = await fetch('/api/admin/new-front', { method: 'POST', headers: { 'x-rebuild-token': token.trim() }, body: JSON.stringify({ key: row.key }) });
            if (res.status === 401 || res.status === 403) {
              stop.current = true;
              setNote(res.status === 401 ? 'That token is wrong.' : 'Rebuilding is switched off on the server.');
              return;
            }
            const j = (await res.json().catch(() => ({}))) as { result?: string; error?: string };
            if (j.result === 'changed') { why = 'was being saved by its owner just now'; continue; }
            if (!j.result) { why = j.error ?? `HTTP ${res.status}`; continue; }
            why = '';
            if (j.result === 'rebuilt') { made++; setRebuilt((v) => v + 1); setSample((s) => (s.length < 4 ? [...s, row] : s)); }
            else if (j.result === 'already') { setAlready((v) => v + 1); started--; }
            else { setSkipped((s) => [...s, row.id]); started--; }
            setSettled((s) => new Set(s).add(row.key));
            break;
          } catch (e) {
            why = e instanceof Error ? e.message : 'network error';
          }
        }
        if (why) setFails((f) => [...f, { id: row.id, why }]);
        n++;
        if (n > 10) setEta(`about ${Math.max(1, Math.round((((Date.now() - t0) / n) * (total - n)) / 60000))} min left`);
      }
    };
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, want) }, worker));
    setEta('');
    if (made) {
      setNote('Updating the database…');
      const ok = await fetch('/api/admin/sync-db', { method: 'POST' }).then((r) => r.ok, () => false);
      setNote(ok ? 'Database updated.' : 'The calendars are saved, but the database update failed. Press "Sync to database" in /admin/ops.');
    }
    setRunning(false);
  };

  return (
    <section className="ad-card">
      <div className="ad-card-h">
        <div>
          <h2>Move everyone to the new front (lower logo)</h2>
          <p>
            Checks each saved calendar and moves it to the new front if it still has the old one, with or without a stored photo. The old version is copied to a backup folder first.
            Keep this tab open until it finishes. If it stops, press the button again: finished ones are skipped.
          </p>
        </div>
      </div>
      <div className="ad-pad">
        <div className="ad-stats">
          <div className="ad-stat"><b>{left.length.toLocaleString('en-IN')}</b><span>left to check{running && eta ? ` · ${eta}` : ''}</span></div>
          <div className="ad-stat"><b>{rebuilt.toLocaleString('en-IN')}</b><span>rebuilt</span></div>
          <div className="ad-stat"><b>{already.toLocaleString('en-IN')}</b><span>already on the new front</span></div>
          <div className="ad-stat"><b>{skipped.length}</b><span>not recognised (left as they are)</span></div>
          <div className={`ad-stat${fails.length ? ' warn' : ''}`}><b>{fails.length}</b><span>failed</span></div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
          <button type="button" className="ad-btn" disabled={running || !token.trim() || !left.length} onClick={() => void run(3)}>Try 3 first</button>
          <button type="button" className="ad-btn primary" disabled={running || !token.trim() || !left.length} onClick={() => void run()}>Rebuild all ({left.length.toLocaleString('en-IN')})</button>
          {running && <button type="button" className="ad-btn" onClick={() => { stop.current = true; }}>Stop</button>}
        </div>
        {note && <p role="status" style={{ marginTop: 10 }}>{note}</p>}
        {skipped.length > 0 && <p style={{ marginTop: 10 }}>Not recognised: {skipped.slice(0, 50).join(', ')}</p>}
        {fails.length > 0 && <ul style={{ margin: '10px 0 0', paddingLeft: 18 }}>{fails.slice(0, 100).map((f) => <li key={f.id}>{f.id}: {f.why}</li>)}</ul>}
        {sample.length > 0 && (
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 14 }}>
            {sample.map((r) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={r.key} src={`/api/admin/thumb?k=${encodeURIComponent(r.key)}&v=front-${encodeURIComponent(r.updated)}`} alt={`Rebuilt calendar of ${r.name || r.id}`} style={{ width: 240, border: '1px solid #E6E2DA' }} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
