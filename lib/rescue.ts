import { HOLE, PHOTO_UNDERLAP, loadImage } from '@/lib/calendar';

/** Size and photo opening of a calendar saved with the first design (before the 2027 artwork change): same opening size, 47 px up-left. */
export const OLD_W = 2101;
export const OLD_H = 2701;
const OLD_HOLE = { x: HOLE.x - 47, y: HOLE.y - 47 };
/** The photo layer: the opening plus the underlap that tucks beneath the frame (993 x 750). */
export const LAYER = { w: HOLE.w + 2 * PHOTO_UNDERLAP, h: HOLE.h + 2 * PHOTO_UNDERLAP };
export const MASK_URL = '/old-photo-mask-v1.png';

/**
 * Fills every pixel that is not `valid` from its nearest valid neighbours, one ring per pass (each gets the average of the known
 * pixels around it). Valid pixels are never touched, so real photo pixels pass through unchanged. Returns how many pixels stayed unfilled.
 * Used for the few px under the old frame's edge, which the new frame covers or anti-aliases over.
 */
export function fillInvalid(px: Uint8ClampedArray, valid: Uint8Array, w: number, h: number, maxPasses = 40): number {
  const known = valid.slice();
  let left = 0;
  for (let i = 0; i < known.length; i++) if (!known[i]) left++;
  for (let pass = 0; pass < maxPasses && left > 0; pass++) {
    const fresh: number[] = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (known[i]) continue;
        let n = 0, r = 0, g = 0, b = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w || (!dx && !dy)) continue;
            const j = yy * w + xx;
            if (!known[j]) continue;
            n++; r += px[j * 4]; g += px[j * 4 + 1]; b += px[j * 4 + 2];
          }
        }
        if (n) {
          px[i * 4] = Math.round(r / n); px[i * 4 + 1] = Math.round(g / n); px[i * 4 + 2] = Math.round(b / n); px[i * 4 + 3] = 255;
          fresh.push(i);
        }
      }
    }
    if (!fresh.length) break; // nothing valid anywhere to grow from
    for (const i of fresh) known[i] = 1; // applied after the pass, so each ring grows by one pixel only
    left -= fresh.length;
  }
  return left;
}

let maskPromise: Promise<Uint8Array> | null = null;
/** Which pixels of the photo layer are real photo in an old-design calendar (frame and its soft edge excluded). */
function oldPhotoMask(): Promise<Uint8Array> {
  if (!maskPromise) {
    maskPromise = (async () => {
      const img = await loadImage(MASK_URL);
      if (!img || img.naturalWidth !== LAYER.w || img.naturalHeight !== LAYER.h) throw new Error('photo mask missing');
      const c = document.createElement('canvas');
      c.width = LAYER.w;
      c.height = LAYER.h;
      const x = c.getContext('2d', { willReadFrequently: true });
      if (!x) throw new Error('canvas');
      x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, LAYER.w, LAYER.h).data;
      const m = new Uint8Array(LAYER.w * LAYER.h);
      for (let i = 0; i < m.length; i++) m[i] = d[i * 4] > 127 ? 1 : 0;
      return m;
    })().catch((e) => {
      maskPromise = null;
      throw e;
    });
  }
  return maskPromise;
}

/**
 * Takes the photo back out of an old-design calendar JPEG, pixel for pixel (no resizing: the new frame's opening is the same size),
 * and returns it as the photo layer `drawCalendar` expects. Throws 'older layout' for any other calendar size, so nothing is guessed.
 */
export async function photoFromOldCalendar(jpeg: Blob): Promise<HTMLImageElement> {
  const [bmp, mask] = await Promise.all([createImageBitmap(jpeg), oldPhotoMask()]);
  try {
    if (bmp.width !== OLD_W || bmp.height !== OLD_H) throw new Error(`older layout (${bmp.width}x${bmp.height})`);
    const c = document.createElement('canvas');
    c.width = LAYER.w;
    c.height = LAYER.h;
    const x = c.getContext('2d', { willReadFrequently: true });
    if (!x) throw new Error('canvas');
    x.drawImage(bmp, OLD_HOLE.x - PHOTO_UNDERLAP, OLD_HOLE.y - PHOTO_UNDERLAP, LAYER.w, LAYER.h, 0, 0, LAYER.w, LAYER.h);
    const data = x.getImageData(0, 0, LAYER.w, LAYER.h);
    if (fillInvalid(data.data, mask, LAYER.w, LAYER.h) > 0) throw new Error('photo could not be completed');
    x.putImageData(data, 0, 0);
    const png = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
    if (!png) throw new Error('encode');
    const url = URL.createObjectURL(png);
    try {
      const img = await loadImage(url);
      if (!img) throw new Error('photo layer failed');
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
  } finally {
    bmp.close();
  }
}
