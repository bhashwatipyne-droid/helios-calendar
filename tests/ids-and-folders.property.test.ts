import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { STORED_ID_RE, displayLabel, normaliseArn, normaliseEmployeeEmail } from '@/lib/auth';
import map from '@/lib/data/arn-folders.json';
import { calendarKey, isAllowedKey, parseKey, photoKey, placeOf, seg } from '@/lib/folders';

const RUNS = { numRuns: Number(process.env.RUNS) || 2000 };
const digits = (min: number, max: number) => fc.string({ unit: fc.constantFrom(...'0123456789'), minLength: min, maxLength: max });
const localPart = fc.stringMatching(/^[a-z0-9][a-z0-9._+-]{0,30}$/);
const employeeId = localPart.map((l) => normaliseEmployeeEmail(`${l}@helioscapital.in`)).filter((v): v is string => v !== null);
const anyId = fc.oneof(
  digits(4, 6).map((d) => `ARN-${d}`), // mostly not in the sheet
  fc.constantFrom(...Object.keys(map).filter((k) => normaliseArn(k) === k)), // real sheet ids
  employeeId,
);

describe('login ids', () => {
  it('accepts exactly the 4 to 6 digit ARNs, with or without the prefix', () => {
    fc.assert(fc.property(digits(0, 9), fc.constantFrom('', 'ARN-', 'arn ', 'ARN', '  arn-'), (d, prefix) => {
      expect(normaliseArn(prefix + d)).toBe(d.length >= 4 && d.length <= 6 ? `ARN-${d}` : null);
    }), RUNS);
  });

  it('never turns free text into a malformed id', () => {
    fc.assert(fc.property(fc.string({ unit: 'binary' }), (s) => {
      for (const id of [normaliseArn(s), normaliseEmployeeEmail(s)]) if (id !== null) expect(id).toMatch(STORED_ID_RE);
    }), RUNS);
  });

  it('refuses every email outside the corporate domain', () => {
    fc.assert(fc.property(fc.emailAddress().filter((e) => !e.toLowerCase().endsWith('@helioscapital.in')), (e) => {
      expect(normaliseEmployeeEmail(e)).toBeNull();
    }), RUNS);
  });

  it('shows an employee their own email', () => {
    fc.assert(fc.property(localPart, (l) => {
      const id = normaliseEmployeeEmail(`${l}@helioscapital.in`);
      if (id) expect(displayLabel(id)).toBe(`${l}@helioscapital.in`);
    }), { ...RUNS, examples: [['a_at_b'], ['a_at']] });
  });
});

describe('storage folders', () => {
  it('the admin can download every calendar and photo that can be saved', () => {
    fc.assert(fc.property(anyId, (id) => {
      expect(isAllowedKey(calendarKey(id))).toBe(true);
      expect(isAllowedKey(photoKey(id))).toBe(true);
    }), { ...RUNS, examples: [['EMP-a+b_at_helioscapital.in']] });
  });

  it('a saved file is read back with the same id and folders', () => {
    fc.assert(fc.property(anyId, (id) => {
      const p = parseKey(calendarKey(id));
      const place = placeOf(id);
      expect(p?.id).toBe(id);
      expect(p?.legacy).toBe(false);
      // Unmapped ARNs and employees have no city folder; a sheet entry with a blank city is filed under "Unknown".
      const inSheet = place && !id.startsWith('EMP-');
      expect([p?.city, p?.pincode]).toEqual(inSheet ? [seg(place.city), seg(place.pincode, 10)] : ['', '']);
    }), RUNS);
  });

  it('two different people never share a file', () => {
    fc.assert(fc.property(anyId, anyId, (a, b) => {
      if (a !== b) expect(calendarKey(a)).not.toBe(calendarKey(b));
    }), RUNS);
  });

  it('no key outside the calendar and photo folders is ever downloadable', () => {
    fc.assert(fc.property(fc.string(), fc.constantFrom('', 'logs/2027/', 'calendars/2027/../', 'photos/2027/../../', '/calendars/2027/'), (s, prefix) => {
      expect(isAllowedKey(`${prefix || 'x'}${s}.jpg`)).toBe(false);
    }), RUNS);
  });
});
