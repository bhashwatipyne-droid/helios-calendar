import { PAGE_H, PAGE_W } from '@/lib/calendar';

/** Final print size: 2195 x 2795 px = 7 x 9 in at 300 dpi plus 4 mm bleed on every side. */
export const JPEG_W = PAGE_W;
export const JPEG_H = PAGE_H;
export const JPEG_QUALITY = 100;

/**
 * Print JPEG, encoded with jpeg-js at quality 100 and full-resolution colour (4:4:4).
 * The browser's own canvas.toBlob() always halves the colour resolution (4:2:0), which blurs the coloured
 * text and icon edges — visible against the designer's file — so we encode it ourselves.
 */
export async function canvasToJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  const x = canvas.getContext('2d');
  if (!x) throw new Error('canvas');
  if (canvas.width !== JPEG_W || canvas.height !== JPEG_H) throw new Error('unexpected canvas size');
  const { data } = x.getImageData(0, 0, JPEG_W, JPEG_H); // opaque: the page is painted on cream, so no alpha to flatten
  await new Promise((r) => setTimeout(r, 0)); // let the "busy" state paint before the ~1 s encode
  const { encode } = await import('jpeg-js');
  const jpg = encode({ data, width: JPEG_W, height: JPEG_H }, JPEG_QUALITY);
  return new Blob([new Uint8Array(jpg.data)], { type: 'image/jpeg' });
}

export function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** The photo the user placed (already cropped to 4:3), as a JPEG for the design team. Capped at 2480 px wide. */
export async function photoToJpeg(img: HTMLImageElement): Promise<Blob> {
  const s = Math.min(1, 2480 / img.naturalWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * s);
  c.height = Math.round(img.naturalHeight * s);
  const x = c.getContext('2d');
  if (!x) throw new Error('canvas');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, c.width, c.height);
  x.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92));
  if (!blob) throw new Error('photo');
  return blob;
}

/** Reports a save/creation problem to /api/log (stored in R2 for the admin). Never throws; if the phone is offline the report can't be sent either. */
export function reportError(stage: string, detail: string, extra: Record<string, unknown> = {}) {
  try {
    const body = JSON.stringify({
      stage,
      detail,
      ...extra,
      online: typeof navigator !== 'undefined' ? navigator.onLine : undefined,
      connection: (navigator as unknown as { connection?: { effectiveType?: string } }).connection?.effectiveType,
      ua: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      page: typeof location !== 'undefined' ? location.pathname : '',
    });
    void fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
  } catch {
    /* logging must never break the page */
  }
}

const STALL_MS = 45000; // base wait without any sign of progress before giving up on an attempt
const MIN_BYTES_PER_MS = 20; // slowest upload we still wait for: about 20 KB/s
const GIVE_UP_MS = 6 * 60 * 1000; // no new attempt after this; the page then offers "Retry save"
const RETRY_WAITS_MS = [1500, 4000, 8000, 15000, 25000]; // so 6 attempts, riding out about a minute without a connection

export type SaveResult = 'saved' | 'signed-out' | 'closed' | 'offline' | 'failed';

/** The server said no for good (logged out, form closed): retrying can't help. */
class PermanentError extends Error {
  constructor(public result: 'signed-out' | 'closed', message: string) {
    super(message);
  }
}

/**
 * PUTs the file with XMLHttpRequest because fetch() can't report upload progress. The time limit restarts whenever
 * data moves, so a slow connection can finish. It also allows for the file size: Safari reports megabytes as sent
 * when they are only queued, so silence can mean "still sending". Returns '' on success, else why it failed.
 */
function putFile(url: string, blob: Blob, onSent: (share: number) => void): Promise<string> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    const limit = STALL_MS + blob.size / MIN_BYTES_PER_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (why: string) => {
      clearTimeout(timer);
      resolve(why);
    };
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        done(`stalled (no progress for ${Math.round(limit / 1000)} s)`);
        xhr.abort();
      }, limit);
    };
    xhr.upload.onprogress = (e) => {
      alive();
      if (e.total > 0) onSent(0.95 * (e.loaded / e.total)); // the last 5% is the server's OK
    };
    xhr.upload.onload = alive; // everything sent; now waiting for the reply
    xhr.onload = () => done(xhr.status >= 200 && xhr.status < 300 ? '' : `R2 PUT HTTP ${xhr.status}`);
    xhr.onerror = () => done('network error');
    xhr.onabort = () => done('aborted');
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'image/jpeg');
    alive();
    xhr.send(blob);
  });
}

/** One attempt: fresh presigned URLs, then PUT straight to R2. Returns '' on success, else why it failed. */
async function putOnce(which: 'jpg' | 'photo', blob: Blob, onSent: (share: number) => void): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), STALL_MS);
  let url: string;
  try {
    const r = await fetch('/api/upload-urls', { method: 'POST', signal: ctrl.signal });
    if (r.status === 401 || r.status === 403) throw new PermanentError(r.status === 401 ? 'signed-out' : 'closed', `upload-urls HTTP ${r.status}`);
    if (!r.ok) return `upload-urls HTTP ${r.status}`;
    url = ((await r.json()) as { jpg: string; photo: string })[which];
  } finally {
    clearTimeout(timer);
  }
  return putFile(url, blob, onSent);
}

/** Has this person already got a calendar saved? null = could not find out. */
export async function checkStored(waitsMs: number[] = []): Promise<boolean | null> {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch('/api/calendar-status', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (res.ok) return (await res.json()).stored === true;
      if (res.status < 500) return null; // logged out or closed: asking again won't help
    } catch {
      // offline or too slow: try again below
    }
    if (i >= waitsMs.length) return null;
    await new Promise((r) => setTimeout(r, waitsMs[i]));
  }
}

/** Waits `ms`, then until the page is on screen: phones cut the network of a page in the background (e.g. while the user looks at the download). */
async function waitToRetry(ms: number) {
  await new Promise((r) => setTimeout(r, ms));
  if (document.visibilityState === 'visible') return;
  await new Promise<void>((resolve) => {
    const onChange = () => {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onChange);
      resolve();
    };
    document.addEventListener('visibilitychange', onChange);
  });
}

async function putWithRetry(which: 'jpg' | 'photo', blob: Blob, onSent: (share: number) => void): Promise<SaveResult> {
  let result: SaveResult = 'failed';
  const reasons: string[] = [];
  const started = Date.now();
  for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
    if (attempt > 0) {
      if (Date.now() - started > GIVE_UP_MS) break;
      await waitToRetry(RETRY_WAITS_MS[attempt - 1]);
    }
    try {
      onSent(0); // each attempt starts over
      const why = await putOnce(which, blob, onSent);
      if (!why) {
        onSent(1);
        if (reasons.length) reportError('save-recovered', `${which} saved on attempt ${attempt + 1}`, { which, kb: Math.round(blob.size / 1024), reasons });
        return 'saved';
      }
      reasons.push(why);
    } catch (e) {
      reasons.push(e instanceof Error ? (e.name === 'AbortError' ? `upload-urls timeout (${STALL_MS / 1000} s)` : `${e.name}: ${e.message}`) : 'network error');
      if (e instanceof PermanentError) {
        result = e.result;
        break;
      }
    }
  }
  reportError('save-failed', `${which} not saved after ${reasons.length} attempt${reasons.length === 1 ? '' : 's'}`, { which, kb: Math.round(blob.size / 1024), reasons });
  return result === 'failed' && navigator.onLine === false ? 'offline' : result;
}

/**
 * Asks the server to write this save into the database table. The calendar is already safe in storage, so the user
 * never waits for this or sees it fail; a failure is reported, and "Sync to database" in /admin fills the gap.
 */
async function recordSave() {
  let why = '';
  for (const wait of [0, 2000, 10000]) {
    if (wait) await new Promise((r) => setTimeout(r, wait));
    try {
      const res = await fetch('/api/saved', { method: 'POST', keepalive: true }); // keepalive: still sent if the page closes now
      if (res.ok) return;
      why = `saved HTTP ${res.status}`;
      if (res.status < 500) break;
    } catch (e) {
      why = e instanceof Error ? `${e.name}: ${e.message}` : 'network error';
    }
  }
  reportError('db-not-updated', why);
}

/**
 * Stores the finished calendar JPEG and the cropped photo placed in it (for the design team) in Cloudflare R2.
 * Fixed keys per distributor => a repeat overwrites. Each file is tried up to 6 times because mobile connections drop.
 * Returns 'saved' only when BOTH files are really saved, else why not. `onProgress` gets the share uploaded so far, 0 to 1.
 */
export async function storeFinalCalendar(jpeg: Blob, photo: Blob, onProgress: (share: number) => void = () => {}): Promise<SaveResult> {
  const sent = { jpg: 0, photo: 0 };
  const track = (which: 'jpg' | 'photo') => (share: number) => {
    sent[which] = share;
    onProgress((sent.jpg * jpeg.size + sent.photo * photo.size) / (jpeg.size + photo.size));
  };
  const results = await Promise.all([putWithRetry('jpg', jpeg, track('jpg')), putWithRetry('photo', photo, track('photo'))]);
  const order: SaveResult[] = ['signed-out', 'closed', 'offline', 'failed']; // the most useful thing to tell the user
  const problem = order.find((r) => results.includes(r));
  if (problem) return problem;
  void recordSave();
  return 'saved';
}
