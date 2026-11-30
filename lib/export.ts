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

/**
 * Stores the finished calendar JPEG in Cloudflare R2 — never the user's original photo.
 * Fixed key per distributor => a repeat overwrites. Returns true only when the file is really saved.
 */
export async function storeFinalCalendar(jpeg: Blob): Promise<boolean> {
  try {
    const r = await fetch('/api/upload-urls', { method: 'POST' });
    if (!r.ok) return false;
    const { jpg } = (await r.json()) as { jpg: string };
    const put = await fetch(jpg, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg });
    return put.ok;
  } catch {
    return false;
  }
}
