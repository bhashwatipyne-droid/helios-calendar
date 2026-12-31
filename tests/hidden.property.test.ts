import { describe, expect, it } from 'vitest';
import { isCleared, isHidden, isLot2 } from '../lib/hidden';

describe('hidden and released entries', () => {
  it('matches listed ids, ignoring leading zeros in ARNs', () => {
    for (const id of ['ARN-135009', 'ARN-0181278', 'ARN-184140', 'ARN-322929']) {
      expect(isLot2(id)).toBe(true);
      expect(isHidden(id)).toBe(false);
    }
    expect(isLot2('ARN-1812780')).toBe(false);
    expect(isHidden('EMP-sosthab.laik_at_helioscapital.in')).toBe(true);
    expect(isHidden('EMP-sosthab_laik_at_helioscapital.in')).toBe(false);
    expect(isHidden('ARN-9539')).toBe(false); // cleared by the client for printing
    expect(isCleared('ARN-009539')).toBe(true);
    expect(isCleared('ARN-18523')).toBe(true);
  });
});
