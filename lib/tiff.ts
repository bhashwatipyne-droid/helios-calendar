import { zlibSync } from 'fflate';

/** Print resolution written into the file: the calendar is 7 x 9 in (plus bleed) at 300 dpi. */
export const TIFF_DPI = 300;
const ROWS_PER_STRIP = 64;

/**
 * Baseline TIFF, 8-bit RGB, little-endian, Deflate (Adobe, zlib) compression with horizontal predictor, 300 ppi.
 * Opens in Photoshop, Illustrator, InDesign, Affinity, GIMP, Preview and print RIPs. Lossless: the pixels are exactly the input's.
 * `rgb` is width*height*3 bytes, row by row. It is not modified.
 */
export function encodeTiff(rgb: Uint8Array, width: number, height: number): Uint8Array {
  if (rgb.length !== width * height * 3) throw new Error('bad pixel buffer');
  const stride = width * 3;
  const strips: Uint8Array[] = [];
  for (let y0 = 0; y0 < height; y0 += ROWS_PER_STRIP) {
    const rows = Math.min(ROWS_PER_STRIP, height - y0);
    const raw = rgb.slice(y0 * stride, (y0 + rows) * stride);
    for (let r = 0; r < rows; r++) {
      const o = r * stride;
      for (let i = stride - 1; i >= 3; i--) raw[o + i] = (raw[o + i] - raw[o + i - 3]) & 255; // predictor 2: each pixel minus the one on its left
    }
    strips.push(zlibSync(raw, { level: 4 }));
  }

  const n = strips.length;
  const entries = 14;
  const dataStart = 8;
  const dataLen = strips.reduce((s, b) => s + b.length, 0);
  const extraStart = dataStart + dataLen + ((dataLen & 1) ? 1 : 0); // keep the tables word-aligned
  const bpsAt = extraStart; // 3 shorts
  const offsAt = bpsAt + 6; // n longs
  const cntsAt = offsAt + 4 * n; // n longs
  const resAt = cntsAt + 4 * n; // 2 rationals (xres, yres share one value)
  const ifdAt = resAt + 8;
  const total = ifdAt + 2 + entries * 12 + 4;

  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49], 0); // "II"
  v.setUint16(2, 42, true);
  v.setUint32(4, ifdAt, true);

  const offsets: number[] = [];
  let p = dataStart;
  for (const s of strips) {
    offsets.push(p);
    out.set(s, p);
    p += s.length;
  }
  for (let i = 0; i < 3; i++) v.setUint16(bpsAt + 2 * i, 8, true);
  offsets.forEach((o, i) => v.setUint32(offsAt + 4 * i, o, true));
  strips.forEach((s, i) => v.setUint32(cntsAt + 4 * i, s.length, true));
  v.setUint32(resAt, TIFF_DPI, true);
  v.setUint32(resAt + 4, 1, true);

  let e = ifdAt;
  v.setUint16(e, entries, true);
  e += 2;
  const SHORT = 3;
  const LONG = 4;
  const RATIONAL = 5;
  const put = (tag: number, type: number, count: number, value: number) => {
    v.setUint16(e, tag, true);
    v.setUint16(e + 2, type, true);
    v.setUint32(e + 4, count, true);
    if (type === SHORT && count === 1) v.setUint16(e + 8, value, true);
    else v.setUint32(e + 8, value, true);
    e += 12;
  };
  put(256, LONG, 1, width);
  put(257, LONG, 1, height);
  put(258, SHORT, 3, bpsAt);
  put(259, SHORT, 1, 8); // Deflate
  put(262, SHORT, 1, 2); // RGB
  put(273, LONG, n, n === 1 ? offsets[0] : offsAt);
  put(277, SHORT, 1, 3);
  put(278, LONG, 1, ROWS_PER_STRIP);
  put(279, LONG, n, n === 1 ? strips[0].length : cntsAt);
  put(282, RATIONAL, 1, resAt);
  put(283, RATIONAL, 1, resAt);
  put(284, SHORT, 1, 1); // chunky
  put(296, SHORT, 1, 2); // inches
  put(317, SHORT, 1, 2); // horizontal predictor (tags must be in ascending order, so this is last)
  return out;
}
