import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { fillInvalid } from '@/lib/rescue';

describe('fillInvalid', () => {
  it('never changes valid pixels, fills all others from inside the valid range', () => {
    fc.assert(
      fc.property(fc.integer({ min: 3, max: 25 }), fc.integer({ min: 3, max: 25 }), fc.integer(), (w, h, seed) => {
        let s = seed >>> 0;
        const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) >>> 8) / 16777216;
        const px = new Uint8ClampedArray(w * h * 4);
        const valid = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i++) { px[i * 4] = rnd() * 256; px[i * 4 + 1] = rnd() * 256; px[i * 4 + 2] = rnd() * 256; px[i * 4 + 3] = 255; valid[i] = rnd() < 0.5 ? 1 : 0; }
        valid[0] = 1; // at least one real pixel
        const before = px.slice();
        let lo = [255, 255, 255], hi = [0, 0, 0];
        for (let i = 0; i < w * h; i++) if (valid[i]) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], before[i * 4 + c]); hi[c] = Math.max(hi[c], before[i * 4 + c]); }
        const left = fillInvalid(px, valid, w, h, 200);
        expect(left).toBe(0);
        for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) {
          if (valid[i]) expect(px[i * 4 + c]).toBe(before[i * 4 + c]);
          else { expect(px[i * 4 + c]).toBeGreaterThanOrEqual(lo[c]); expect(px[i * 4 + c]).toBeLessThanOrEqual(hi[c]); }
        }
      }),
      { numRuns: 60 },
    );
  });
  it('reports pixels it could not reach when nothing is valid', () => {
    expect(fillInvalid(new Uint8ClampedArray(4 * 4 * 4), new Uint8Array(16), 4, 4)).toBe(16);
  });
});
