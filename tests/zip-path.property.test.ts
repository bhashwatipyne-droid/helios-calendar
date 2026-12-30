import { describe, expect, it } from 'vitest';
import { zipPath } from '../app/admin/zips';

const row = (rm: string, city: string, pincode = '') => ({ rm, city, pincode }) as Parameters<typeof zipPath>[0];

describe('zipPath', () => {
  it('files calendars by city with no RM folder', () => {
    expect(zipPath(row('Asha', 'Pune'), 'calendars/2027/Asha/Pune/411001/D_ARN-1.jpg')).toBe('Pune/Asha_D_ARN-1.jpg');
  });
  it('keeps employees together and collects missing cities', () => {
    expect(zipPath(row('Employees', ''), 'calendars/2027/Employees/EMP-a.jpg')).toBe('Employees/Employees_EMP-a.jpg');
    expect(zipPath(row('Asha', 'Unknown'), 'calendars/2027/x/D.jpg')).toBe('No city/Asha_D.jpg');
  });
  it('merges spellings but keeps the two Aurangabads apart', () => {
    const at = (city: string, pin: string) => zipPath(row('A', city, pin), 'calendars/2027/x/D.jpg').split('/')[0];
    expect(at('Bengaluru', '560001')).toBe('Bangalore');
    expect(at('Unknown', '201303')).toBe('Noida');
    expect(at('Aurangabad', '824101')).toBe('Aurangabad (Bihar)');
    expect(at('Aurangabad', '431001')).toBe('Aurangabad');
  });
});
