import fc from 'fast-check';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { storeFinalCalendar } from '@/lib/export';

/** What one attempt meets on the network. */
type Net = 'ok' | 'drop' | 'server-error' | 'hang' | 'url-500' | 'url-drop' | 'logged-out';
const net = fc.constantFrom<Net>('ok', 'drop', 'server-error', 'hang', 'url-500', 'url-drop', 'logged-out');

let plan: Record<'jpg' | 'photo', Net[]>;
let slow: { chunks: number; gapMs: number };
let tries: Record<'jpg' | 'photo', number>;
let stored: Set<string>;
let recordCalls: number; // how often the database was asked to record the save
let recordReplies: (number | 'drop')[];
let shares: number[]; // everything the progress bar was told
let reports: { stage: string; which: string }[];
const JPG = new Blob([new Uint8Array(4000)]);
const PHOTO = new Blob([new Uint8Array(300)]);
let urlCalls: ('jpg' | 'photo')[];

class FakeXhr {
  upload: { onprogress?: (e: { loaded: number; total: number }) => void; onload?: () => void } = {};
  onload?: () => void; onerror?: () => void; onabort?: () => void;
  status = 0;
  private url = '';
  private dead = false;
  open(_m: string, url: string) { this.url = url; }
  setRequestHeader() {}
  abort() { this.dead = true; this.onabort?.(); }
  send() {
    const [which, what] = this.url.split(':') as ['jpg' | 'photo', Net];
    if (what === 'hang') return;
    if (what === 'drop') { setTimeout(() => this.onerror?.(), 10); return; }
    for (let i = 1; i <= slow.chunks; i++) setTimeout(() => !this.dead && this.upload.onprogress?.({ loaded: i, total: slow.chunks }), i * slow.gapMs);
    setTimeout(() => {
      if (this.dead) return;
      this.status = what === 'ok' ? 200 : 503;
      if (what === 'ok') stored.add(which);
      this.onload?.();
    }, slow.chunks * slow.gapMs + 10);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal('fetch', async (url: string, init: { body?: string }) => {
    if (url === '/api/log') { reports.push(JSON.parse(init.body!)); return new Response('{}'); }
    if (url === '/api/saved') {
      recordCalls++;
      expect([...stored].sort()).toEqual(['jpg', 'photo']); // never before both files are stored
      const r = recordReplies.shift() ?? 200;
      if (r === 'drop') throw new TypeError('Load failed');
      return new Response('{}', { status: r });
    }
    // Both files ask for URLs; each file's own next step decides the answer it gets.
    const which = urlCalls.shift()!;
    const what = plan[which][tries[which]++] ?? 'drop';
    if (what === 'url-drop') throw new TypeError('Load failed');
    if (what === 'url-500') return new Response('{}', { status: 500 });
    if (what === 'logged-out') return new Response('{}', { status: 403 });
    return new Response(JSON.stringify({ [which]: `${which}:${what}` }));
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** One file at a time is scripted; the other always succeeds at once. */
async function run(which: 'jpg' | 'photo', steps: Net[], speed = { chunks: 1, gapMs: 100 }, database: (number | 'drop')[] = []) {
  recordCalls = 0;
  recordReplies = [...database];
  const other = which === 'jpg' ? 'photo' : 'jpg';
  plan = { jpg: ['ok'], photo: ['ok'], [which]: steps } as typeof plan;
  tries = { jpg: 0, photo: 0 };
  stored = new Set();
  reports = [];
  shares = [];
  slow = speed;
  urlCalls = ['jpg', 'photo', ...Array<'jpg' | 'photo'>(10).fill(which)];
  const result = storeFinalCalendar(JPG, PHOTO, (s) => shares.push(s));
  await vi.advanceTimersByTimeAsync(60 * 60_000);
  expect(tries[other]).toBe(1);
  return { saved: (await result) === 'saved', tries: tries[which] };
}

it('says "saved" exactly when both files really reached storage, whatever the network does', async () => {
  await fc.assert(fc.asyncProperty(fc.constantFrom('jpg' as const, 'photo' as const), fc.array(net, { minLength: 6, maxLength: 6 }), async (which, steps) => {
    const r = await run(which, steps);
    expect(r.saved).toBe(stored.has('jpg') && stored.has('photo'));
    expect(r.tries).toBeLessThanOrEqual(6);
    // It stops at the first success or "logged out", and otherwise keeps trying to the end.
    const stop = steps.findIndex((s) => s === 'ok' || s === 'logged-out');
    expect(r.tries).toBe(stop === -1 ? 6 : stop + 1);
    expect(r.saved).toBe(steps[stop] === 'ok');
    // The bar stays within 0 to 100%, and reaches 100% only when everything is saved.
    expect(shares.every((s) => s >= 0 && s <= 1)).toBe(true);
    expect(shares.includes(1)).toBe(r.saved);
    expect(recordCalls).toBe(r.saved ? 1 : 0);
    // Every failure is reported, and nothing is reported as failed when it was saved.
    expect(reports.some((x) => x.stage === 'save-failed')).toBe(!r.saved);
  }), { numRuns: 400 });
});

it('never cuts off an upload that is still moving, however long it takes', async () => {
  await fc.assert(fc.asyncProperty(fc.integer({ min: 1, max: 60 }), fc.integer({ min: 1, max: 44_000 }), async (chunks, gapMs) => {
    const r = await run('jpg', ['ok'], { chunks, gapMs });
    expect(r).toEqual({ saved: true, tries: 1 });
  }), { numRuns: 200 });
});

it('tells the user the real reason: logged out or form closed is never blamed on the internet', async () => {
  for (const [status, expected] of [[401, 'signed-out'], [403, 'closed']] as const) {
    vi.stubGlobal('fetch', async () => new Response('{}', { status }));
    expect(await storeFinalCalendar(JPG, PHOTO)).toBe(expected);
  }
});

it('a database problem never turns a saved calendar into a failure, and is reported if it lasts', async () => {
  const reply = fc.constantFrom<number | 'drop'>(200, 500, 503, 'drop');
  await fc.assert(fc.asyncProperty(fc.array(reply, { minLength: 3, maxLength: 3 }), async (database) => {
    const r = await run('jpg', ['ok'], undefined, database);
    expect(r.saved).toBe(true);
    const ok = database.indexOf(200);
    expect(recordCalls).toBe(ok < 0 ? 3 : ok + 1);
    expect(reports.some((x) => x.stage === 'db-not-updated')).toBe(ok < 0);
  }), { numRuns: 100 });
});
