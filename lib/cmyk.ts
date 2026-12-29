import { CMYK_LUT_B64 } from './cmykLut';

const N = 33;
let lut: Uint8Array | null = null;
function table(): Uint8Array {
  if (!lut) {
    const bin = atob(CMYK_LUT_B64);
    lut = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) lut[i] = bin.charCodeAt(i);
  }
  return lut;
}

/**
 * Converts RGBA pixels (sRGB) to CMYK, 4 bytes per pixel, through a colour-managed table (FOGRA39 coated), with trilinear
 * interpolation between table points. Alpha is ignored (the calendar is fully opaque).
 */
export function rgbaToCmyk(rgba: Uint8ClampedArray | Uint8Array, w: number, h: number): Uint8Array {
  const t = table();
  const out = new Uint8Array(w * h * 4);
  const s = (N - 1) / 255;
  const sy = N, sz = N * N;
  for (let p = 0, o = 0; p < rgba.length; p += 4, o += 4) {
    const fr = rgba[p] * s, fg = rgba[p + 1] * s, fb = rgba[p + 2] * s;
    let r0 = fr | 0, g0 = fg | 0, b0 = fb | 0;
    if (r0 >= N - 1) r0 = N - 2;
    if (g0 >= N - 1) g0 = N - 2;
    if (b0 >= N - 1) b0 = N - 2;
    const dr = fr - r0, dg = fg - g0, db = fb - b0;
    const i0 = ((b0 * N + g0) * N + r0) * 4;
    for (let c = 0; c < 4; c++) {
      const a = i0 + c;
      const c00 = t[a] * (1 - dr) + t[a + 4] * dr;
      const c10 = t[a + sy * 4] * (1 - dr) + t[a + sy * 4 + 4] * dr;
      const c01 = t[a + sz * 4] * (1 - dr) + t[a + sz * 4 + 4] * dr;
      const c11 = t[a + (sy + sz) * 4] * (1 - dr) + t[a + (sy + sz) * 4 + 4] * dr;
      const v = (c00 * (1 - dg) + c10 * dg) * (1 - db) + (c01 * (1 - dg) + c11 * dg) * db;
      out[o + c] = v + 0.5;
    }
  }
  return out;
}

/** zlib-compresses bytes (what a PDF's FlateDecode expects). */
export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
