import { describe, expect, it } from 'vitest';
import { zipPath } from '../app/admin/zips';

const row = (rm: string, city: string) => ({ rm, city }) as Parameters<typeof zipPath>[0];

describe('zipPath', () => {
  it('files calendars by city with no RM folder', () => {
    expect(zipPath(row('Asha', 'Pune'), 'calendars/2027/Asha/Pune/411001/D_ARN-1.jpg')).toBe('Pune/Asha_D_ARN-1.jpg');
  });
  it('keeps employees together and collects missing cities', () => {
    expect(zipPath(row('Employees', ''), 'calendars/2027/Employees/EMP-a.jpg')).toBe('Employees/Employees_EMP-a.jpg');
    expect(zipPath(row('Asha', 'Unknown'), 'calendars/2027/x/D.jpg')).toBe('No city/Asha_D.jpg');
  });
});
