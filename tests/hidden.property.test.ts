import { describe, expect, it } from 'vitest';
import { isHidden } from '../lib/hidden';

describe('isHidden', () => {
  it('matches listed ids, ignoring leading zeros in ARNs', () => {
    expect(isHidden('ARN-9539')).toBe(true);
    expect(isHidden('ARN-009539')).toBe(true);
    expect(isHidden('EMP-sosthab.laik_at_helioscapital.in')).toBe(true);
    expect(isHidden('ARN-95390')).toBe(false);
  });
});
