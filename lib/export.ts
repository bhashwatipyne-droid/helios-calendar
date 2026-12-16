/** Final print size: 2101 x 2701 px (7 x 9 in at 300 dpi, same as the designer's export). */
export const JPEG_W = 2101;
export const JPEG_H = 2701;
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

/** One attempt: fresh presigned URLs, then PUT straight to R2 (45 s limit so a stalled mobile connection fails fast and can retry). Returns '' on success, else why it failed. */
async function putOnce(which: 'jpg' | 'photo', blob: Blob): Promise<string> {
  const r = await fetch('/api/upload-urls', { method: 'POST' });
  if (!r.ok) return `upload-urls HTTP ${r.status}`;
  const url = ((await r.json()) as { jpg: string; photo: string })[which];
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const put = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: blob, signal: ctrl.signal });
    return put.ok ? '' : `R2 PUT HTTP ${put.status}`;
  } finally {
    clearTimeout(timer);
  }
}

async function putWithRetry(which: 'jpg' | 'photo', blob: Blob): Promise<boolean> {
  const reasons: string[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const why = await putOnce(which, blob);
      if (!why) {
        if (reasons.length) reportError('save-recovered', `${which} saved on attempt ${attempt + 1}`, { which, kb: Math.round(blob.size / 1024), reasons });
        return true;
      }
      reasons.push(why);
    } catch (e) {
      reasons.push(e instanceof Error ? (e.name === 'AbortError' ? 'timeout (45 s)' : `${e.name}: ${e.message}`) : 'network error');
    }
    if (attempt < 2) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
  }
  reportError('save-failed', `${which} not saved after 3 attempts`, { which, kb: Math.round(blob.size / 1024), reasons });
  return false;
}

/**
 * Stores the finished calendar JPEG and the cropped photo placed in it (for the design team) in Cloudflare R2.
 * Fixed keys per distributor => a repeat overwrites. Each file is tried up to 3 times because mobile connections drop.
 * Returns true only when BOTH files are really saved.
 */
export async function storeFinalCalendar(jpeg: Blob, photo: Blob): Promise<boolean> {
  const [a, b] = await Promise.all([putWithRetry('jpg', jpeg), putWithRetry('photo', photo)]);
  return a && b;
}
