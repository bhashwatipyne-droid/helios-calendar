import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ASSETS, PAGE_H, PAGE_W } from '@/lib/calendar';
import { frontOf, swapFront } from '@/lib/front-swap';

const GREEN = { r: 57, g: 83, b: 53 };
const bar = (top: number) => ({ input: { create: { width: 442, height: 50, channels: 3 as const, background: GREEN } }, left: 1635, top });
const page = (photo: string, barTop: number) => sharp({ create: { width: PAGE_W, height: PAGE_H, channels: 3, background: photo } }).composite([bar(barTop)]).jpeg({ quality: 100 }).toBuffer();

describe('front swap', () => {
  it('moves an old-front calendar to the artwork, keeping the photo in the opening', async () => {
    const r = await swapFront(await page('#3366cc', 268), null);
    expect(r.front).toBe('old');
    expect(r.from).toBe('calendar');
    const out = await sharp(r.jpeg!).raw().toBuffer({ resolveWithObject: true });
    expect([out.info.width, out.info.height]).toEqual([PAGE_W, PAGE_H]);
    expect(frontOf(out.data, PAGE_W, PAGE_H)).toBe('new');
    const art = await sharp(readFileSync(`public${ASSETS.overlay}`)).raw().toBuffer();
    let worst = 0, photo = 0;
    for (let i = 0; i < PAGE_W * PAGE_H; i += 7) {
      const want = art[i * 4 + 3] === 255 ? [art[i * 4], art[i * 4 + 1], art[i * 4 + 2]] : art[i * 4 + 3] === 0 ? [0x33, 0x66, 0xcc] : null;
      if (want) want.forEach((v, c) => { const d = Math.abs(out.data[i * 3 + c] - v); if (art[i * 4 + 3]) worst = Math.max(worst, d); else photo = Math.max(photo, d); });
    }
    expect(worst).toBeLessThan(12);
    expect(photo).toBeLessThan(12);
  }, 30000);
  it('uses the stored photo only when it is the picture in the calendar', async () => {
    const cal = await page('#3366cc', 268);
    const p = (bg: string) => sharp({ create: { width: 1200, height: 900, channels: 3, background: bg } }).jpeg().toBuffer();
    expect((await swapFront(cal, await p('#3366cc'))).from).toBe('photo');
    expect((await swapFront(cal, await p('#cc6633'))).from).toBe('calendar');
  }, 30000);
  it('leaves new-front, unknown and wrong-size calendars alone', async () => {
    expect(await swapFront(await page('#3366cc', 306), null)).toEqual({ front: 'new' });
    expect(await swapFront(await sharp({ create: { width: PAGE_W, height: PAGE_H, channels: 3, background: '#fff' } }).jpeg().toBuffer(), null)).toEqual({ front: 'unknown' });
    expect(await swapFront(await sharp({ create: { width: 2101, height: 2701, channels: 3, background: '#fff' } }).jpeg().toBuffer(), null)).toEqual({ front: 'unknown' });
  }, 30000);
});
