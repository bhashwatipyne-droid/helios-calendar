import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { makeThumb } from '@/lib/thumb';

describe('makeThumb', () => {
  it('shrinks a calendar-sized JPEG, keeping its proportions', async () => {
    const big = await sharp({ create: { width: 2101, height: 2701, channels: 3, background: '#c33' } }).jpeg().toBuffer();
    const out = await makeThumb(big);
    const m = await sharp(out).metadata();
    expect(m.format).toBe('jpeg');
    expect(m.width).toBe(520);
    expect(m.height).toBe(Math.round((2701 * 520) / 2101));
    expect(out.length).toBeLessThan(big.length);
  });
});
