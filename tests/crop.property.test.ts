import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CROP_ASPECT, arnFromFileName, cropRect } from '@/lib/crop';

describe('cropRect', () => {
  it('is always 4:3 and inside the picture', () => {
    fc.assert(
      fc.property(fc.integer({ min: 200, max: 6000 }), fc.integer({ min: 200, max: 6000 }), fc.double({ min: 0.5, max: 10, noNaN: true }), fc.double({ min: -1, max: 2, noNaN: true }), fc.double({ min: -1, max: 2, noNaN: true }), (w, h, z, px, py) => {
        const r = cropRect(w, h, z, px, py);
        expect(r.w / r.h).toBeCloseTo(CROP_ASPECT, 6);
        expect(r.x).toBeGreaterThanOrEqual(-1e-6);
        expect(r.y).toBeGreaterThanOrEqual(-1e-6);
        expect(r.x + r.w).toBeLessThanOrEqual(w + 1e-6);
        expect(r.y + r.h).toBeLessThanOrEqual(h + 1e-6);
      }),
    );
  });
  it('zoom 1 uses the full width of a portrait and the full height of a landscape', () => {
    expect(cropRect(1000, 2000, 1, 0.5, 0).w).toBeCloseTo(1000);
    expect(cropRect(4000, 1000, 1, 0.5, 0).h).toBeCloseTo(1000);
  });
});

describe('arnFromFileName', () => {
  it('reads the ARN and drops leading zeros', () => {
    expect(arnFromFileName('ARN-122765 (2).jpeg')).toBe('ARN-122765');
    expect(arnFromFileName('arn 25839.jpg')).toBe('ARN-25839');
    expect(arnFromFileName('ARN_039409.png')).toBe('ARN-39409');
    expect(arnFromFileName('ARN -181278_Bigbucks.jpg')).toBe('ARN-181278');
  });
  it('returns nothing for files without an ARN', () => {
    expect(arnFromFileName('Vedika D.jpg')).toBe('');
    expect(arnFromFileName('ARN-12.jpg')).toBe('');
  });
});

import { idFromFileName } from '@/lib/crop';
describe('idFromFileName', () => {
  it('reads an ARN first, then a corporate email, else nothing', () => {
    expect(idFromFileName('ARN-25839.jpeg')).toBe('ARN-25839');
    expect(idFromFileName('vedika_dhuri@helioscapital.in.jpg')).toBe('EMP-vedika_dhuri_at_helioscapital.in');
    expect(idFromFileName('Priya_Singh@HelioScapital.in.png')).toBe('EMP-priya_singh_at_helioscapital.in');
    expect(idFromFileName('someone@gmail.com.jpg')).toBe('');
    expect(idFromFileName('Vedika D.jpg')).toBe('');
  });
});
