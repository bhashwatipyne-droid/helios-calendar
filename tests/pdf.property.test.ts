import { describe, it, expect } from 'vitest';
import { jpegToPdf } from '@/app/admin/zips';

/** Smallest JPEG-shaped bytes the PDF writer needs: SOI, a SOF0 header (8-bit, w x h, 3 channels), then some payload. */
const fakeJpeg = (w: number, h: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1, 1, 2, 3, 4, 0xff, 0xd9]);

describe('jpegToPdf', () => {
  it('builds a one-page PDF around the untouched JPEG bytes, with a trim box for the 2195 x 2795 calendar', () => {
    const j = fakeJpeg(2195, 2795);
    const pdf = jpegToPdf(j);
    const text = new TextDecoder('latin1').decode(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Width 2195 /Height 2795');
    expect(text).toContain('/MediaBox [0 0 526.80 670.80]');
    expect(text).toContain('/TrimBox [11.28 11.28 515.52 659.52]');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    // the JPEG is stored as-is
    expect(text).toContain(new TextDecoder('latin1').decode(j));
  });
  it('rejects data that is not a JPEG', () => {
    expect(() => jpegToPdf(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toThrow();
  });
});
