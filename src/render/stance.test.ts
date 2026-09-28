import { describe, expect, it } from 'vitest';
import { bodyEdgeSign, bodyYawSign } from './stance';

describe('bodyEdgeSign', () => {
  it('regular keeps the geometric edge; goofy (mirrored rig) flips it', () => {
    expect(bodyEdgeSign('regular')).toBe(1);
    expect(bodyEdgeSign('goofy')).toBe(-1);
  });

  it('the goofy mirror also reverses rotations about the vertical', () => {
    expect(bodyYawSign('regular')).toBe(1);
    expect(bodyYawSign('goofy')).toBe(-1);
  });
});
