import { describe, expect, it } from 'vitest';
import { FoliageContact, type FoliageRider } from './pinepeakFoliageContact';

const tree = { x: 0, y: 0, z: 0, scale: 1 };
const rider = (x: number, z = 2, active = true, y = 2): FoliageRider => ({
  position: { x, y, z },
  velocity: { x: 14, y: 0, z: 0 },
  active,
});
describe('foliage contact', () => {
  it('detects a swept brush even with both endpoints outside the crown', () => {
    const contact = new FoliageContact([tree]);
    contact.update(rider(-4), 0);
    expect(contact.update(rider(4), 0.1)).toHaveLength(1);
    expect(contact.update(rider(-4), 0.2)).toHaveLength(0);
    expect(contact.update(rider(4), 1.1)).toHaveLength(1);
  });
  it('ignores trunks, airborne riders above the crown, lifts and teleports', () => {
    for (const [a, b] of [
      [rider(-4, 0), rider(4, 0)],
      [rider(-4, 2, true, 20), rider(4, 2, true, 20)],
      [rider(-4), rider(4, 2, false)],
      [rider(-20), rider(20)],
    ]) {
      const contact = new FoliageContact([tree]);
      contact.update(a!, 0);
      expect(contact.update(b!, 0.1)).toHaveLength(0);
    }
  });
  it('does not emit after a disabled interval or while stationary', () => {
    const contact = new FoliageContact([tree]);
    contact.update(rider(-4), 0);
    contact.update(rider(0, 2, false), 0.1);
    expect(contact.update(rider(2), 0.2)).toEqual([]);
    expect(contact.update({ ...rider(2), velocity: { x: 0, y: 0, z: 0 } }, 0.3)).toEqual([]);
  });
});
