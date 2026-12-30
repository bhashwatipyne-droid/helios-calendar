import { describe, expect, it } from 'vitest';
import { displayLabel, employeeEmail, isNameOnlyId, nameOnlyId, normaliseEmployeeEmail } from '@/lib/auth';
import { idFromFileName } from '@/lib/crop';
import { calendarKey, isAllowedKey, parseKey } from '@/lib/folders';

describe('employees added by name (email not known)', () => {
  const id = 'EMP-ashutosh-m_at_no-email';
  it('comes from an "Employee - Name" file name', () => {
    expect(idFromFileName('Employee - Ashutosh M.jpg')).toBe(id);
    expect(idFromFileName('Employee - Ashutosh M (1).jpg')).toBe(id);
    expect(idFromFileName('Ashutosh M.jpg')).toBe('');
    expect(idFromFileName('a_b@helioscapital.in.jpg')).toBe('EMP-a_b_at_helioscapital.in');
    expect(nameOnlyId(' -- ')).toBeNull();
  });
  it('is filed under Employees and reads back', () => {
    const key = calendarKey(id);
    expect(key).toBe(`calendars/2027/Employees/${id}.jpg`);
    expect(isAllowedKey(key)).toBe(true);
    expect(parseKey(key)?.id).toBe(id);
    expect(displayLabel(id)).toBe('Ashutosh M');
  });
  it('never changes real emails and can never log in', () => {
    expect(isNameOnlyId('EMP-a_b_at_helioscapital.in')).toBe(false);
    expect(employeeEmail('EMP-a_b_at_helioscapital.in')).toBe('a_b@helioscapital.in');
    expect(normaliseEmployeeEmail('ashutosh-m@no-email')).toBeNull();
  });
});
