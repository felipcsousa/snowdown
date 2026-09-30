import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';
import { buildPinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import { gameplayGap } from './pinepeakEnclosure';
import {
  buildBeacons,
  MAST_BOX,
  placeBeacons,
  type BeaconMast,
} from './pinepeakBeacons';

const MAST: BeaconMast = {
  x: 12,
  z: -34,
  height: 12,
  flag: [2.6, 1.6],
  colors: [0xe63b2e, 0xffffff, 0xe63b2e],
  zone: 'test',
};

describe('pinepeak beacons — the pole merge must never come back null', () => {
  it('a synthetic mast yields a beacon-poles mesh with non-empty geometry', () => {
    const { group, dispose } = buildBeacons([MAST], () => 0);
    // beacon-poles is only added when mergeGeometries(poles) succeeds; the old
    // indexed-cylinder + non-indexed-icosahedron mix made it return null and
    // silently dropped every mast from the scene.
    const poles = group.getObjectByName('beacon-poles') as THREE.Mesh | undefined;
    expect(poles, 'beacon-poles missing: the pole merge returned null').toBeDefined();
    const pos = poles!.geometry.getAttribute('position');
    expect(pos.count).toBeGreaterThan(0);
    // Pole (cylinder) and knob (icosahedron) merged into one body: the mesh
    // spans the buried base up to the knob's crown.
    poles!.geometry.computeBoundingBox();
    const box = poles!.geometry.boundingBox!;
    expect(box.min.y).toBeCloseTo(-0.3, 5);
    expect(box.max.y).toBeGreaterThan(MAST.height + 0.2);
    expect(box.max.y).toBeLessThan(MAST.height + 0.5);
    dispose();
  });

  it('every flag hangs on its own mast: the pinned edge (aWave 0) touches the pole', () => {
    const { group, dispose } = buildBeacons([MAST], () => 0);
    const flags = group.getObjectByName('beacon-flags') as THREE.Mesh | undefined;
    expect(flags).toBeDefined();
    const geo = flags!.geometry;
    const pos = geo.getAttribute('position');
    const wave = geo.getAttribute('aWave');
    expect(wave).toBeDefined();
    let pinned = 0;
    for (let i = 0; i < wave.count; i++) {
      if (wave.getX(i) >= 1e-6) continue;
      pinned++;
      // Pinned within the mast's solid footprint: no visible gap at the pole.
      const dx = pos.getX(i) - MAST.x;
      const dz = pos.getZ(i) - MAST.z;
      expect(Math.hypot(dx, dz)).toBeLessThanOrEqual(MAST_BOX.width / 2);
    }
    expect(pinned).toBeGreaterThan(0);
    dispose();
  });
});

describe('pinepeak beacons — the village plaza is a line of masts, not a tower', () => {
  const mountain = buildPinePeakMountain();
  const masts = placeBeacons(mountain.terrain, mountain.definition.lifts, []);
  const village = masts.filter((m) => m.zone === 'village');

  it('every plaza mast flies a single flag and stays short enough to read as a mast', () => {
    expect(village.length).toBeGreaterThan(0);
    for (const m of village) {
      expect(m.colors, 'plaza masts fly ONE flag each').toHaveLength(1);
      expect(m.height).toBeLessThanOrEqual(18);
    }
  });

  it('the plaza masts spread across the plaza as a line', () => {
    if (village.length < 2) return;
    const xs = village.map((m) => m.x).sort((a, b) => a - b);
    expect(xs[xs.length - 1]! - xs[0]!).toBeGreaterThanOrEqual(30);
  });

  it('one 30 m anchor mast with a single big flag rises behind the line', () => {
    // QA round 2: the 16 m line reads 6.6-7.2 px from the summit camera; a
    // 30 m mast reads ~12.9 px — the landmark, without the old flag stack.
    const anchor = masts.find((m) => m.zone === 'village-anchor');
    expect(anchor, 'village-anchor mast missing').toBeDefined();
    expect(anchor!.height).toBe(30);
    expect(anchor!.flag).toEqual([5.5, 3.3]);
    expect(anchor!.colors).toHaveLength(1);
    // Behind the line = further up-slope (toward the summit, +z) than each
    // 16 m line mast, and clear of the fire pit and terraces.
    for (const m of village) expect(anchor!.z).toBeGreaterThan(m.z);
    expect(
      gameplayGap(mountain.terrain, mountain.definition.lifts, anchor!.x, anchor!.z),
    ).toBeGreaterThan(7);
  });

  it('placement is deterministic', () => {
    expect(placeBeacons(mountain.terrain, mountain.definition.lifts, [])).toEqual(masts);
  });
});
