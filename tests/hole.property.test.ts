import { describe, expect, it } from 'vitest';
import { BLEED, HOLE, PAGE_H, PAGE_W, TRIM, holeFor } from '@/lib/calendar';

describe('page with bleed', () => {
  it('is the 7 x 9 in trim plus 4 mm (47 px at 300 dpi) on every side', () => {
    expect(TRIM).toEqual({ x: BLEED, y: BLEED, w: 2101, h: 2701 });
    expect(PAGE_W).toBe(TRIM.w + 2 * BLEED);
    expect(PAGE_H).toBe(TRIM.h + 2 * BLEED);
  });
  it('finds the photo opening in new and pre-bleed calendars', () => {
    expect(holeFor(PAGE_W, PAGE_H)).toEqual(HOLE);
    expect(holeFor(2101, 2701)).toEqual({ ...HOLE, x: HOLE.x - BLEED, y: HOLE.y - BLEED });
    expect(holeFor(1000, 1000)).toBeNull();
  });
});
