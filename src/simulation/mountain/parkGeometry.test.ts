import { describe, expect, it } from 'vitest';
import type { KickerDefinition } from './MountainDefinition';
import { jibStation, kickerRampAt, kickerStation, landingZone } from './parkGeometry';

const k: KickerDefinition = {
  id: 'k',
  pisteId: 'p',
  size: 'M',
  origin: { x: 0, y: 0, z: 0 },
  dirX: 0,
  dirZ: -1,
  length: 10,
  width: 8,
  height: 2,
  lip: { x: 0, y: 2, z: -10 },
  deckHeight: 1.5,
  deckLength: 7,
  landingLength: 16,
  sweetFromM: 9,
  sweetToM: 30,
  approachM: 60,
};

describe('parkGeometry', () => {
  it('kicker stations measure along the axis and across it', () => {
    expect(kickerStation(k, 1, -4)).toEqual({ along: 4, across: 1 });
  });

  it('finds the ramp a contact is on (and only the ramp)', () => {
    expect(kickerRampAt([k], 0, -9)?.kicker.id).toBe('k');
    expect(kickerRampAt([k], 0, 5)).toBeNull(); // uphill of the foot
    expect(kickerRampAt([k], 0, -15)).toBeNull(); // past the lip (deck)
    expect(kickerRampAt([k], 6, -5)).toBeNull(); // beside it
  });

  it('touchdowns fall short (knuckle), in the sweet spot or long', () => {
    expect(landingZone(k, 0, -14)).toBe('knuckle');
    expect(landingZone(k, 0, -30)).toBe('sweet');
    expect(landingZone(k, 0, -45)).toBe('long');
    expect(landingZone(k, 0, 20)).toBe('none');
  });

  it('jib stations: fraction along the box and signed offset', () => {
    const j = { a: { x: 0, y: 1, z: 0 }, b: { x: 0, y: 0.5, z: -8 }, halfWidth: 0.6 };
    const st = jibStation(j, 0.3, -4);
    expect(st.t).toBeCloseTo(0.5);
    expect(Math.abs(st.offset)).toBeCloseTo(0.3);
    expect(st.length).toBeCloseTo(8);
  });
});
