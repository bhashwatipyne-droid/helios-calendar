import { describe, it, expect } from 'vitest';
import { cmykPdfFromRgba } from '@/app/admin/zips';
import { rgbaToCmyk } from '@/lib/cmyk';

const px = (r: number, g: number, b: number) => new Uint8Array([r, g, b, 255]);

describe('rgbaToCmyk', () => {
  it('maps white to no ink and black to heavy K', () => {
    expect([...rgbaToCmyk(px(255, 255, 255), 1, 1)]).toEqual([0, 0, 0, 0]);
    const k = rgbaToCmyk(px(0, 0, 0), 1, 1);
    expect(k[3]).toBeGreaterThan(220);
  });
  it('keeps a pure red away from cyan and a pure blue away from yellow', () => {
    const r = rgbaToCmyk(px(255, 0, 0), 1, 1);
    expect(r[0]).toBeLessThan(10);
    expect(r[1]).toBeGreaterThan(200);
    const b = rgbaToCmyk(px(0, 0, 255), 1, 1);
    expect(b[2]).toBeLessThan(40);
  });
});

describe('cmykPdfFromRgba', () => {
  it('writes a CMYK, Flate-compressed one-page PDF with the trim box', async () => {
    const w = 2195, h = 2795;
    const rgba = new Uint8Array(w * h * 4).fill(255);
    const pdf = await cmykPdfFromRgba(rgba, w, h);
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text).toContain('/ColorSpace /DeviceCMYK');
    expect(text).toContain('/Filter /FlateDecode');
    expect(text).toContain('/TrimBox [11.28 11.28 515.52 659.52]');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
  });
});
