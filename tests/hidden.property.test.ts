import { describe, expect, it } from 'vitest';
import { isCleared, isHidden, isLot2 } from '../lib/hidden';

describe('isHidden', () => {
  it('matches listed ids, ignoring leading zeros in ARNs', () => {
    expect(isHidden('ARN-135009')).toBe(true);
    expect(isHidden('ARN-0135009')).toBe(true);
    expect(isHidden('EMP-sosthab.laik_at_helioscapital.in')).toBe(true);
    expect(isHidden('ARN-1350090')).toBe(false);
    expect(isHidden('ARN-9539')).toBe(false); // cleared by the client for printing
    expect(isCleared('ARN-009539')).toBe(true);
    expect(isCleared('ARN-18523')).toBe(true);
    expect(isHidden('EMP-sosthab_laik_at_helioscapital.in')).toBe(false);
  });
});
