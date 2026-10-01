import { describe, expect, it } from 'vitest';
import { contactShadowShape } from './ContactShadow';

describe('contactShadowShape', () => {
  it('is darkest and tightest on the snow', () => {
    const grounded = contactShadowShape(0);
    expect(grounded.scale).toBe(1);
    expect(grounded.opacity).toBeGreaterThan(0.4);
  });

  it('thins and widens monotonically with height', () => {
    let previous = contactShadowShape(0);
    for (let h = 1; h <= 14; h++) {
      const shape = contactShadowShape(h);
      expect(shape.opacity).toBeLessThan(previous.opacity);
      expect(shape.scale).toBeGreaterThanOrEqual(previous.scale);
      previous = shape;
    }
  });

  it('still marks the landing on a normal jump and vanishes far above', () => {
    expect(contactShadowShape(4).opacity).toBeGreaterThan(0.15);
    expect(contactShadowShape(14).opacity).toBe(0);
    expect(contactShadowShape(-1)).toEqual(contactShadowShape(0));
  });
});
