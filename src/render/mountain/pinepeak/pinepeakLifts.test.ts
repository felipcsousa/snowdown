import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { LiftLoop } from '../../../simulation/mountain/LiftLoop';
import type { ChairPose } from '../../../simulation/mountain/LiftSystem';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import { PinePeakLiftVisuals, chairBarOpen } from './pinepeakLifts';

/** A steep 400 m line with one tower span long enough to matter. */
const lift = {
  id: 'test',
  returnSide: 1,
  path: Array.from({ length: 30 }, (_, i) => ({ x: 0, y: 10 + i * 6, z: i * 14 })),
} as unknown as LiftDefinition;

const SEAT_DROP_M = 1.8;

function posesOf(loop: LiftLoop, arcs: readonly number[]): ChairPose[] {
  return arcs.map((arc) => {
    const p = loop.poseAt(arc, { x: 0, y: 0, z: 0, yaw: 0 });
    return { position: { x: p.x, y: p.y - SEAT_DROP_M, z: p.z }, yaw: p.yaw, arc };
  });
}

describe('PinePeak lift visuals', () => {
  const visuals = new PinePeakLiftVisuals(lift, 8, () => 0);
  const loop = new LiftLoop(lift.path, 1);

  it('draws the rope where the chairs ride: through every path point', () => {
    const lines = visuals.group.children.filter((o): o is THREE.Line => o instanceof THREE.Line);
    const up = lines[0]!.geometry.getAttribute('position');
    expect(up.count).toBe(lift.path.length);
    lift.path.forEach((p, i) => {
      expect(up.getX(i)).toBeCloseTo(p.x);
      expect(up.getY(i)).toBeCloseTo(p.y);
      expect(up.getZ(i)).toBeCloseTo(p.z);
    });
  });

  it('hangs every chair from the rope by its grip, mid-span and on the climb', () => {
    // Mid-span between towers, where a sagging rope would drop away.
    const arcs = [40, 97, 160, 233, 301];
    visuals.update(posesOf(loop, arcs));
    const m = new THREE.Matrix4();
    arcs.forEach((arc, i) => {
      visuals.chairMatrix(i, m);
      // Sway turns the chair about the grip, so the grip itself stays put:
      // 2.25 m up the hanger (the rope's height in the chair model).
      const grip = new THREE.Vector3(0, 2.3, 0.35).applyMatrix4(m);
      const rope = loop.poseAt(arc - 0.35, { x: 0, y: 0, z: 0, yaw: 0 });
      expect(grip.y - 0.05, `arc ${arc}`).toBeCloseTo(rope.y, 1);
      expect(Math.hypot(grip.x - rope.x, grip.z - rope.z), `arc ${arc}`).toBeLessThan(0.05);
    });
  });
});

describe('chair restraint bar', () => {
  const LINE = 800;
  const TOTAL = 1640;

  it('is up through both stations and down on the line, both ways', () => {
    // Loading point, and the riders settling in just after it.
    expect(chairBarOpen(0, LINE, TOTAL)).toBe(1);
    expect(chairBarOpen(8, LINE, TOTAL)).toBe(1);
    // The line up.
    expect(chairBarOpen(30, LINE, TOTAL)).toBe(0);
    expect(chairBarOpen(LINE / 2, LINE, TOTAL)).toBe(0);
    // Up before the rider gets ready to stand (the last ~11 m), and through
    // the unloading point and the wheel behind it.
    expect(chairBarOpen(LINE - 16, LINE, TOTAL)).toBe(1);
    expect(chairBarOpen(LINE, LINE, TOTAL)).toBe(1);
    expect(chairBarOpen(LINE + 10, LINE, TOTAL)).toBe(1);
    // The way back down.
    expect(chairBarOpen(LINE + 60, LINE, TOTAL)).toBe(0);
    expect(chairBarOpen(TOTAL - 60, LINE, TOTAL)).toBe(0);
    // Back into the bottom station, ready for whoever boards.
    expect(chairBarOpen(TOTAL - 10, LINE, TOTAL)).toBe(1);
  });

  it('moves without a jump', () => {
    let last = chairBarOpen(0, LINE, TOTAL);
    for (let arc = 0.5; arc <= TOTAL; arc += 0.5) {
      const open = chairBarOpen(arc, LINE, TOTAL);
      expect(Math.abs(open - last)).toBeLessThan(0.06);
      last = open;
    }
    // The loop closes on itself: the wrap from `total` to 0 is seamless.
    expect(chairBarOpen(TOTAL, LINE, TOTAL)).toBe(chairBarOpen(0, LINE, TOTAL));
  });
});
