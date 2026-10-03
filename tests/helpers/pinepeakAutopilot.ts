import * as THREE from 'three';
import { SnowboarderAvatar } from '../../src/render/objects/SnowboarderAvatar';
import { RapierPhysicsAdapter } from '../../src/physics/RapierPhysicsAdapter';
import { Simulation } from '../../src/simulation/Simulation';
import { ASSIST_BY_MODE } from '../../src/simulation/controls/ControlTypes';
import { createInputSnapshot } from '../../src/simulation/state/InputSnapshot';
import { FIXED_DT, GRAVITY } from '../../src/simulation/config';
import {
  buildPinePeakMountain,
  type PinePeakMountain,
} from '../../src/simulation/mountain/pinepeak/pinepeakMountain';
import { createPinePeakWorld } from '../../src/app/pinepeakBundle';
import { placePinePeakScenery } from '../../src/render/mountain/pinepeak/pinepeakWorld';
import type { TrimeshDesc } from '../../src/physics/PhysicsWorld';

/**
 * PinePeak autopilot: steers along a piste's centerline (Simple mode, brakes
 * above a cruise speed, tucks when slow, skates when crawling) on the real
 * Rapier world with every obstacle collider. Shared by the rideability test
 * (medal calibration) and the flow analysis tool (tools/pinepeak/flow.ts).
 */

let cached: {
  mountain: PinePeakMountain;
  scenery: ReturnType<typeof placePinePeakScenery>;
  obstacles: TrimeshDesc;
  rideable: TrimeshDesc;
} | null = null;
export function world(): {
  mountain: PinePeakMountain;
  scenery: ReturnType<typeof placePinePeakScenery>;
  obstacles: TrimeshDesc;
  rideable: TrimeshDesc;
} {
  if (!cached) {
    const mountain = buildPinePeakMountain();
    const scenery = placePinePeakScenery(mountain);
    cached = { mountain, scenery, obstacles: scenery.obstacles, rideable: scenery.rideable };
  }
  return cached;
}

const CRUISE_MS: Record<string, number> = {
  green: 13,
  orange: 14,
  blue: 14,
  red: 20,
  black: 21,
};

/** Speed the autopilot starts with (m/s): the push a lift exit gives. */
const START_SPEED_MS = 6;

export interface RideTracePoint {
  /** Seconds since the start. */
  t: number;
  /** Nearest centerline index and its arc length (m). */
  s: number;
  speedMs: number;
  x: number;
  z: number;
}

export interface RideResult {
  timeSec: number;
  falls: number;
  finished: boolean;
  /** Lowest capsule bottom clearance over the exact terrain triangles. */
  minTerrainClearance: number;
  /** Worst unbanked board penetration while riding grounded (metres). */
  maxBoardPenetration: number;
  maxRenderedBoardPenetration: number;
  /** One sample every 0.25 s (flow analysis — tools/pinepeak/flow.ts). */
  trace: RideTracePoint[];
}

export async function ride(
  pisteId: string,
  opts: { cruiseScale?: number } = {},
): Promise<RideResult> {
  const { mountain, obstacles, rideable } = world();
  const piste = mountain.definition.pistes.find((p) => p.id === pisteId)!;
  const line = piste.centerline;
  const start = line[1]!;
  const physics = new RapierPhysicsAdapter(GRAVITY);
  await physics.init();
  const avatar = new SnowboarderAvatar();
  const deckVertex = new THREE.Vector3();
  try {
    const setup = createPinePeakWorld(mountain, obstacles, rideable);
    const sim = new Simulation({
      physics,
      worldSetup: (p) => {
        const arena = setup(p);
        p.setTranslation(arena.player, { x: start.x, y: start.y + 1.2, z: start.z });
        return { ...arena, spawn: { x: start.x, y: start.y + 1.2, z: start.z } };
      },
      mountain: mountain.definition,
      seed: 7,
      controlMode: 'simple',
      assist: ASSIST_BY_MODE.simple,
    });
    const cruise =
      CRUISE_MS[piste.difficulty]! * (opts.cruiseScale ?? (process.env.RIDE_FAST ? 1.5 : 1));
    const trace: RideTracePoint[] = [];
    const arc: number[] = [0];
    for (let i = 1; i < line.length; i++) {
      arc.push(arc[i - 1]! + Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.z - line[i - 1]!.z));
    }
    // Start facing down the piste (the spawn yaw is the gate heading).
    (sim.state.player as { yaw: number }).yaw = Math.atan2(
      line[3]!.x - start.x,
      -(line[3]!.z - start.z),
    );
    // Rolling start, as a rider coming off the lift or across the plaza has
    // (the tops of the summit runs are nearly flat for their first 35 m).
    const startYaw = sim.state.player.yaw;
    physics.setLinvel(sim.playerBody, {
      x: Math.sin(startYaw) * START_SPEED_MS,
      y: 0,
      z: -Math.cos(startYaw) * START_SPEED_MS,
    });
    let falls = 0;
    let minTerrainClearance = Infinity;
    let maxBoardPenetration = 0;
    let maxRenderedBoardPenetration = 0;
    let lastCondition = 'RIDING';
    for (let tick = 0; tick < 200 / FIXED_DT; tick++) {
      const p = sim.state.player;
      let nearest = 0;
      let best = Infinity;
      for (let i = 0; i < line.length; i++) {
        const d = Math.hypot(line[i]!.x - p.position.x, line[i]!.z - p.position.z);
        if (d < best) {
          best = d;
          nearest = i;
        }
      }
      // Pure pursuit two samples ahead; when it has drifted off the line it
      // aims closer, so it comes back before the next gate post instead of
      // tracking the bend from a few metres outside.
      const target = line[Math.min(line.length - 1, nearest + (best > 2.5 ? 1 : 2))]!;
      const desired = Math.atan2(target.x - p.position.x, -(target.z - p.position.z));
      // Upcoming bend (heading change over the next ~60 m) caps the speed.
      const a0 = line[Math.min(line.length - 1, nearest)]!;
      const a1 = line[Math.min(line.length - 1, nearest + 2)]!;
      const a2 = line[Math.min(line.length - 1, nearest + 5)]!;
      let bend = Math.atan2(a2.x - a1.x, -(a2.z - a1.z)) - Math.atan2(a1.x - a0.x, -(a1.z - a0.z));
      while (bend > Math.PI) bend -= Math.PI * 2;
      while (bend < -Math.PI) bend += Math.PI * 2;
      const speed = Math.hypot(p.velocity.x, p.velocity.z);
      if (tick % 15 === 0) {
        trace.push({
          t: tick * FIXED_DT,
          s: arc[nearest]!,
          speedMs: speed,
          x: p.position.x,
          z: p.position.z,
        });
      }
      // Steer the board toward the line, damped by the current slip so the
      // board never outruns the line of travel (that's a skid-out).
      const heading = p.yaw;
      let err = desired - heading;
      while (err > Math.PI) err -= Math.PI * 2;
      while (err < -Math.PI) err += Math.PI * 2;
      const input = createInputSnapshot(tick);
      const slipRad = (p.board.slipAngleDeg * Math.PI) / 180;
      input.moveRight = Math.max(-1, Math.min(1, err * 2.0 + slipRad * 0.5));
      const limit = cruise * (1 - Math.min(0.45, Math.abs(bend) * 0.9));
      input.brake = speed > limit ? Math.min(0.6, (speed - limit) / 4) : 0;
      if (Math.abs(p.board.slipAngleDeg) > 25) input.brake = 0;
      input.tuck = speed < cruise * (process.env.RIDE_FAST ? 0.95 : 0.6) ? 1 : 0;
      // Push along on flats (skate) when crawling.
      input.skatePressed = speed < 3 && tick % 40 === 0;
      sim.applyInput(input);
      sim.step();
      const contact = sim.state.player;
      minTerrainClearance = Math.min(
        minTerrainClearance,
        contact.position.y - mountain.terrain.heightAt(contact.position.x, contact.position.z),
      );
      if (contact.grounded) {
        avatar.setPose(
          contact.position,
          contact.boardLateral,
          contact.boardUp,
          contact.boardForward,
          0,
        );
        avatar.clearBoardSurface(
          (origin, dir, maxDist) =>
            physics.raycast(origin, dir, maxDist, sim.playerBody, 'ground')?.distance ?? null,
        );
        avatar.object.updateWorldMatrix(true, true);
        // Independently inspect every vertex of the actual fallback deck,
        // graphics and raised tips after the shipping presentation correction.
        avatar.boardGroup.traverse((node) => {
          if (!(node instanceof THREE.Mesh)) return;
          const vertices = node.geometry.getAttribute('position');
          for (let i = 0; i < vertices.count; i++) {
            deckVertex.fromBufferAttribute(vertices, i).applyMatrix4(node.matrixWorld);
            maxRenderedBoardPenetration = Math.max(
              maxRenderedBoardPenetration,
              mountain.terrain.heightAt(deckVertex.x, deckVertex.z) - deckVertex.y,
            );
          }
        });

        for (const along of [-0.775, 0, 0.775]) {
          for (const across of [-0.16, 0.16]) {
            const x =
              contact.position.x -
              0.74 * contact.boardUp.x +
              along * contact.boardForward.x +
              across * contact.boardLateral.x;
            const z =
              contact.position.z -
              0.74 * contact.boardUp.z +
              along * contact.boardForward.z +
              across * contact.boardLateral.z;
            const y =
              contact.position.y -
              0.74 * contact.boardUp.y +
              along * contact.boardForward.y +
              across * contact.boardLateral.y;
            maxBoardPenetration = Math.max(
              maxBoardPenetration,
              mountain.terrain.heightAt(x, z) - y,
            );
          }
        }
      }
      if (sim.state.player.condition === 'FALLEN' && lastCondition !== 'FALLEN') {
        falls++;
        if (process.env.RIDE_DEBUG) {
          const q = sim.state.player;
          const prevP = sim.previousState.player;
          console.log(
            'FALL',
            tick,
            q.position.x.toFixed(0),
            q.position.y.toFixed(0),
            q.position.z.toFixed(0),
            'v',
            Math.hypot(prevP.velocity.x, prevP.velocity.z).toFixed(1),
            '->',
            Math.hypot(q.velocity.x, q.velocity.z).toFixed(1),
            'g',
            prevP.grounded,
            q.grounded,
            'slip',
            q.board.slipAngleDeg.toFixed(0),
            'nearest',
            nearest,
          );
        }
      }
      lastCondition = sim.state.player.condition;
      const done = sim.mountainSystems!.runSystem.completed[0];
      if (done)
        return {
          timeSec: done.stats.timeSec,
          falls,
          finished: true,
          trace,
          minTerrainClearance,
          maxBoardPenetration,
          maxRenderedBoardPenetration,
        };
    }
    return {
      timeSec: Infinity,
      falls,
      finished: false,
      trace,
      minTerrainClearance,
      maxBoardPenetration,
      maxRenderedBoardPenetration,
    };
  } finally {
    avatar.dispose();
    physics.dispose();
  }
}
