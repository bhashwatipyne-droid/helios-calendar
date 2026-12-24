import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { unzlibSync } from 'fflate';
import { encodeTiff } from '@/lib/tiff';

/** Minimal reader for exactly what encodeTiff writes, used to prove the pixels survive. */
function read(buf: Uint8Array) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  expect(v.getUint16(0, true)).toBe(0x4949);
  expect(v.getUint16(2, true)).toBe(42);
  const ifd = v.getUint32(4, true);
  const n = v.getUint16(ifd, true);
  const tags: Record<number, { type: number; count: number; val: number }> = {};
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    const tag = v.getUint16(e, true);
    expect(tag).toBeGreaterThan(prev); // ascending, as the spec requires
    prev = tag;
    const type = v.getUint16(e + 2, true);
    const count = v.getUint32(e + 4, true);
    tags[tag] = { type, count, val: type === 3 && count === 1 ? v.getUint16(e + 8, true) : v.getUint32(e + 8, true) };
  }
  const w = tags[256].val, h = tags[257].val, rps = tags[278].val, sc = tags[273].count;
  const offs = sc === 1 ? [tags[273].val] : Array.from({ length: sc }, (_, i) => v.getUint32(tags[273].val + 4 * i, true));
  const cnts = sc === 1 ? [tags[279].val] : Array.from({ length: sc }, (_, i) => v.getUint32(tags[279].val + 4 * i, true));
  const px = new Uint8Array(w * h * 3);
  const stride = w * 3;
  offs.forEach((o, si) => {
    const raw = unzlibSync(buf.subarray(o, o + cnts[si]));
    const rows = raw.length / stride;
    for (let r = 0; r < rows; r++) for (let i = 0; i < stride; i++) {
      const prevPx = i >= 3 ? px[(si * rps + r) * stride + i - 3] : 0;
      px[(si * rps + r) * stride + i] = (raw[r * stride + i] + prevPx) & 255;
    }
  });
  return { w, h, px, tags, v };
}

describe('encodeTiff', () => {
  it('round-trips any RGB image exactly, with the print tags', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 40 }), fc.integer({ min: 1, max: 150 }), fc.integer(), (w, h, seed) => {
        const rgb = new Uint8Array(w * h * 3);
        let s = seed >>> 0;
        for (let i = 0; i < rgb.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; rgb[i] = s >>> 24; }
        const copy = rgb.slice();
        const t = read(encodeTiff(rgb, w, h));
        expect(rgb).toEqual(copy); // input untouched
        expect([t.w, t.h]).toEqual([w, h]);
        expect(t.px).toEqual(rgb);
        expect(t.tags[259].val).toBe(8);
        expect(t.tags[262].val).toBe(2);
        expect(t.v.getUint32(t.tags[282].val, true)).toBe(300);
      }),
      { numRuns: 60 },
    );
  });
  it('rejects a wrongly sized buffer', () => {
    expect(() => encodeTiff(new Uint8Array(5), 2, 2)).toThrow();
  });
});
