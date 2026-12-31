import { describe, expect, it } from 'vitest';
import { oneRowPerId, toRow } from '../lib/entries';
import { calendarKey, copyKey, copyNo, isAllowedKey, parseKey, photoKey, photoKeyOf } from '../lib/folders';

const row = (key: string, updated: string) => toRow(key, parseKey(key)!, true, updated, 1);

describe('additional copies', () => {
  const id = 'ARN-18523';
  const main = calendarKey(id);
  const second = copyKey(id, 2);
  it('has its own safe key and photo, and keeps the ARN', () => {
    expect(second).not.toBe(main);
    expect([copyNo(main), copyNo(second)]).toEqual([0, 2]);
    expect(isAllowedKey(second)).toBe(true);
    expect(parseKey(second)?.id).toBe(id);
    expect(photoKeyOf(main, id)).toBe(photoKey(id));
    expect(photoKeyOf(second, id)).not.toBe(photoKey(id));
  });
  it('is listed next to the first calendar, not instead of it', () => {
    expect(oneRowPerId([row(main, '2026-12-31T12:00:00Z'), row(second, '2026-12-31T13:00:00Z')])).toHaveLength(2);
  });
});
