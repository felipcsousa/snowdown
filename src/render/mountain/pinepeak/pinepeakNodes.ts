import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
import {
  LIFTS,
  VILLAGE,
  liftLoadingPlan,
  type XZ,
} from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import type { CrowdPerson } from './pinepeakCrowd';

/**
 * Arrival-area NODES (P22): instead of scattering props across an empty
 * field, every arrival area (the village plaza and each lift base) gets two or
 * three small, dense clusters of life within ~15 m of each other:
 *
 *   - a café terrace  (several café sets + benches + a snowman + skis stuck in
 *                      the snow + a string of lights + a few people),
 *   - a queue         (a serpentine of riders waiting at the loading gate),
 *   - a fire pit      (village only: benches around the fire, people warming
 *                      up, a snowman family).
 *
 * This module is the ONE home of the node centres and of the people who stand
 * in them; the props themselves live in pinepeakAmbientProps (the same spots
 * feed the colliders), the garlands and skis in pinepeakNodeDressing.
 */

export type NodeZone = 'village' | 'summit-express' | 'pine-lift' | 'ridge-lift';

/** A point on a lift's base apron: `along` toward the line, `out` to the
 *  queue side (away from the return rope), both from the loading point. */
export function basePoint(liftId: string, along: number, out: number): XZ {
  const lift = LIFTS.find((l) => l.id === liftId)!;
  const plan = liftLoadingPlan(lift);
  return {
    x: plan.load.x + plan.along.x * along + plan.out.x * out,
    z: plan.load.z + plan.along.z * along + plan.out.z * out,
  };
}

/** Unit vector toward a lift base's queue side (away from the return rope). */
export function baseOut(liftId: string): XZ {
  return liftLoadingPlan(LIFTS.find((l) => l.id === liftId)!).out;
}

/** Yaw that turns a prop's front (glTF +Z) toward a point. */
export function yawToward(x: number, z: number, toX: number, toZ: number): number {
  return Math.atan2(toX - x, toZ - z);
}

// ---------------------------------------------------------------------------
// node centres
// ---------------------------------------------------------------------------

const V = { x: VILLAGE.x, z: VILLAGE.z };

/** Village plaza nodes: the fire pit on the square, a café terrace either side. */
export const VILLAGE_FIRE: XZ = { x: V.x + 1, z: V.z - 2 };
export const VILLAGE_CAFE_EAST: XZ = { x: V.x + 22, z: V.z - 13 };
export const VILLAGE_CAFE_WEST: XZ = { x: V.x - 21, z: V.z - 13 };

/** Where a lift base's café terrace stands (queue-side, a little back). */
export function baseCafeCentre(liftId: string): XZ {
  // Pine Lift's apron is a slope everywhere: the terrace hugs its flattest patch.
  if (liftId === 'pine-lift') return basePoint(liftId, -2, 15);
  if (liftId === 'ridge-lift') return basePoint(liftId, 2, 14);
  return basePoint(liftId, -7, 21);
}

// ---------------------------------------------------------------------------
// people
// ---------------------------------------------------------------------------

/** A crowd member: where, how they stand, and (optionally) where they pace. */
export interface NodePerson extends CrowdPerson {
  zone: NodeZone;
}

type Blocked = (x: number, z: number) => boolean;

/** Deterministic ring/scatter of standing people around a node. */
function around(
  out: NodePerson[],
  zone: NodeZone,
  c: XZ,
  n: number,
  rMin: number,
  rMax: number,
  seed: number,
  blocked: Blocked,
): void {
  for (let i = 0, placed = 0; i < n * 4 && placed < n; i++) {
    const a = ((placed + hash01(seed, i, 71) * 0.9) / n) * Math.PI * 2;
    const r = rMin + Math.sqrt(hash01(seed, i, 73)) * (rMax - rMin);
    const x = c.x + Math.cos(a) * r;
    const z = c.z + Math.sin(a) * r;
    if (blocked(x, z)) continue;
    placed++;
    out.push({
      x,
      z,
      // Mostly turned toward the middle of the node (a fire, a table), with
      // some chatting sideways.
      yaw: yawToward(x, z, c.x, c.z) + (hash01(seed, i, 79) - 0.5) * 1.6,
      riding: false,
      zone,
    });
  }
}

/** A serpentine queue at a lift's loading gate (strapped in, waiting). */
function queue(out: NodePerson[], zone: NodeZone, liftId: string, n: number): void {
  const lift = LIFTS.find((l) => l.id === liftId)!;
  const plan = liftLoadingPlan(lift);
  for (let i = 0; i < n; i++) {
    // Two staggered lanes that drift out from the gate as the line grows.
    const along = -2.4 - i * 0.95;
    const outward = 2.6 + (i % 2) * 1.6 + i * 0.12;
    const x = plan.load.x + plan.along.x * along + plan.out.x * outward;
    const z = plan.load.z + plan.along.z * along + plan.out.z * outward;
    out.push({
      x: x + (hash01(i, 1, 89) - 0.5) * 0.4,
      z: z + (hash01(i, 2, 89) - 0.5) * 0.4,
      // Facing the gate.
      yaw: yawToward(x, z, plan.load.x, plan.load.z),
      riding: true,
      zone,
    });
  }
}

/** Someone pacing between two points (the crowd animates a carried-board walk). */
function walker(
  out: NodePerson[],
  zone: NodeZone,
  from: XZ,
  to: XZ,
  phase: number,
  speed = 1.0,
): void {
  out.push({
    x: from.x,
    z: from.z,
    yaw: yawToward(from.x, from.z, to.x, to.z),
    riding: false,
    zone,
    walk: { toX: to.x, toZ: to.z, speed, phase },
  });
}

/**
 * Everyone who stands, waits or paces in the arrival areas — grouped by
 * node, ~50 in all. `blocked` keeps them off café tables, the fire pit and
 * the snowmen (it is the ambient props' own footprint test).
 */
export function nodePeople(blocked: Blocked): NodePerson[] {
  const out: NodePerson[] = [];
  // Village: warming up at the fire, chatting on the two terraces, a few
  // strollers between them.
  around(out, 'village', VILLAGE_FIRE, 7, 3.6, 7.5, 3, blocked);
  around(out, 'village', VILLAGE_CAFE_EAST, 5, 2.4, 8.5, 5, blocked);
  around(out, 'village', VILLAGE_CAFE_WEST, 5, 2.4, 8.5, 7, blocked);
  walker(out, 'village', { x: V.x - 9, z: V.z + 8 }, { x: V.x + 12, z: V.z - 8 }, 0.1, 1.05);
  walker(out, 'village', { x: V.x + 30, z: V.z + 4 }, { x: V.x + 14, z: V.z - 16 }, 0.5, 0.95);
  walker(out, 'village', { x: V.x - 26, z: V.z + 2 }, { x: V.x - 8, z: V.z - 20 }, 0.8, 1.0);
  // Summit Express: a long queue, a terrace, one passer-by.
  queue(out, 'summit-express', 'summit-express', 10);
  const express = baseCafeCentre('summit-express');
  around(out, 'summit-express', express, 4, 2.4, 7.5, 11, blocked);
  walker(
    out,
    'summit-express',
    basePoint('summit-express', -24, 14),
    basePoint('summit-express', -13, 22),
    0.3,
    1.0,
  );
  // Pine and Ridge bases: a short queue and a couple on the terrace each.
  for (const [id, seed] of [
    ['pine-lift', 13],
    ['ridge-lift', 17],
  ] as const) {
    queue(out, id, id, 7);
    around(out, id, baseCafeCentre(id), 3, 2.4, 7, seed, blocked);
  }
  return out;
}
