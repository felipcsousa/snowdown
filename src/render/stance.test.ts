import { describe, expect, it } from 'vitest';
import { bodyEdgeSign } from './stance';

describe('bodyEdgeSign', () => {
  it('regular forward keeps the geometric edge; goofy or switch flip it; both cancel', () => {
    expect(bodyEdgeSign('regular', false)).toBe(1);
    expect(bodyEdgeSign('goofy', false)).toBe(-1);
    expect(bodyEdgeSign('regular', true)).toBe(-1);
    expect(bodyEdgeSign('goofy', true)).toBe(1);
  });
});
