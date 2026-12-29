import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { ASSETS, HOLE, PAGE_H, PAGE_W, PHOTO_UNDERLAP } from '@/lib/calendar';
import { LAYER, fillInvalid } from '@/lib/rescue';

/**
 * Server-side: moves a saved calendar from the 24 Dec front (logo higher) to the current artwork (29 Dec, logo 38 px lower).
 * Both fronts have the same page size and the same photo opening, so the photo stays exactly where the person put it.
 */
export type Front = 'old' | 'new' | 'unknown';
type Raw = Uint8Array | Uint8ClampedArray | Buffer;

/** The logo's green bar starts at x 1635. Old front: rows 268-318. New front: rows 306-355. */
const BAR = { x: 1639, w: 6 };
function isGreen(px: Raw, y0: number, y1: number): boolean {
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = y0; y < y1; y++) for (let x = BAR.x; x < BAR.x + BAR.w; x++) {
    const i = (y * PAGE_W + x) * 3;
    r += px[i]; g += px[i + 1]; b += px[i + 2]; n++;
  }
  return Math.abs(r / n - 57) < 20 && Math.abs(g / n - 83) < 20 && Math.abs(b / n - 53) < 20;
}
/** Which front a saved calendar (raw RGB, full page) is on, read from the picture itself, not from its save date. */
export function frontOf(px: Raw, w: number, h: number): Front {
  if (w !== PAGE_W || h !== PAGE_H) return 'unknown';
  const high = isGreen(px, 275, 300), low = isGreen(px, 325, 350);
  return high && !low ? 'old' : low && !high ? 'new' : 'unknown';
}

let art: Promise<Buffer> | null = null;
function artwork(): Promise<Buffer> {
  art ??= (async () => {
    const { data, info } = await sharp(await readFile(path.join(process.cwd(), 'public', ASSETS.overlay))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== PAGE_W || info.height !== PAGE_H || info.channels !== 4) throw new Error('artwork size');
    return data;
  })().catch((e) => { art = null; throw e; });
  return art;
}

const LX = HOLE.x - PHOTO_UNDERLAP, LY = HOLE.y - PHOTO_UNDERLAP;
/** Above this average difference (0-255) the stored photo is not the picture in the calendar. */
const SAME_PHOTO = 12;

export type Swap = { front: Front; jpeg?: Buffer; from?: 'photo' | 'calendar' };

/**
 * Returns the calendar on the current artwork, or no jpeg when it is already there / not recognised.
 * Uses the stored photo (best quality) if it really is the picture shown in the calendar; otherwise takes the picture out of the calendar.
 */
export async function swapFront(calendar: Buffer, photo: Buffer | null): Promise<Swap> {
  const { data: cal, info } = await sharp(calendar).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const front = info.channels === 3 ? frontOf(cal, info.width, info.height) : 'unknown';
  if (front !== 'old') return { front };
  const over = await artwork();

  // The photo area as it is in the saved calendar; only fully open pixels are pure photo.
  const layer = new Uint8ClampedArray(LAYER.w * LAYER.h * 4);
  const open = new Uint8Array(LAYER.w * LAYER.h);
  for (let y = 0; y < LAYER.h; y++) for (let x = 0; x < LAYER.w; x++) {
    const s = (y + LY) * PAGE_W + x + LX, d = y * LAYER.w + x;
    layer[d * 4] = cal[s * 3]; layer[d * 4 + 1] = cal[s * 3 + 1]; layer[d * 4 + 2] = cal[s * 3 + 2]; layer[d * 4 + 3] = 255;
    open[d] = over[s * 4 + 3] === 0 ? 1 : 0;
  }

  let from: 'photo' | 'calendar' = 'calendar';
  if (photo) {
    const p = await sharp(photo).rotate().toColourspace('srgb').removeAlpha().resize(LAYER.w, LAYER.h, { fit: 'cover', position: 'centre' }).raw().toBuffer({ resolveWithObject: true }).catch(() => null);
    if (p && p.info.channels === 3) {
      let sum = 0, n = 0;
      for (let i = 0; i < open.length; i++) if (open[i]) {
        sum += Math.abs(p.data[i * 3] - layer[i * 4]) + Math.abs(p.data[i * 3 + 1] - layer[i * 4 + 1]) + Math.abs(p.data[i * 3 + 2] - layer[i * 4 + 2]);
        n += 3;
      }
      if (sum / n < SAME_PHOTO) {
        from = 'photo';
        for (let i = 0; i < open.length; i++) { layer[i * 4] = p.data[i * 3]; layer[i * 4 + 1] = p.data[i * 3 + 1]; layer[i * 4 + 2] = p.data[i * 3 + 2]; }
      }
    }
  }
  if (from === 'calendar' && fillInvalid(layer, open, LAYER.w, LAYER.h, 120) > 0) throw new Error('photo could not be completed');

  const out = Buffer.alloc(PAGE_W * PAGE_H * 3);
  for (let i = 0; i < PAGE_W * PAGE_H; i++) {
    const a = over[i * 4 + 3];
    if (a === 255) { out[i * 3] = over[i * 4]; out[i * 3 + 1] = over[i * 4 + 1]; out[i * 3 + 2] = over[i * 4 + 2]; continue; }
    const x = (i % PAGE_W) - LX, y = ((i / PAGE_W) | 0) - LY;
    if (x < 0 || y < 0 || x >= LAYER.w || y >= LAYER.h) throw new Error('artwork is open outside the photo area');
    const s = (y * LAYER.w + x) * 4;
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round((over[i * 4 + c] * a + layer[s + c] * (255 - a)) / 255);
  }
  // Same print settings as the calendar page: quality 100, full-resolution colour.
  const jpeg = await sharp(out, { raw: { width: PAGE_W, height: PAGE_H, channels: 3 } }).withMetadata({ density: 300 }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer();
  return { front, jpeg, from };
}
