import { describe, expect, it } from 'vitest';
import { stickAxis } from './TouchControls';

describe('stickAxis', () => {
  it('ignores thumb jitter around the origin', () => {
    expect(stickAxis(0)).toBe(0);
    expect(stickAxis(4)).toBe(0);
    expect(stickAxis(-4)).toBe(0);
  });

  it('is odd, monotonic and saturates at the stick range', () => {
    expect(stickAxis(-30)).toBeCloseTo(-stickAxis(30));
    expect(stickAxis(40)).toBeGreaterThan(stickAxis(20));
    expect(stickAxis(56)).toBe(1);
    expect(stickAxis(400)).toBe(1);
    expect(stickAxis(-400)).toBe(-1);
  });
});
