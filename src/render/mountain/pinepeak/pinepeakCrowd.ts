import * as THREE from 'three';
import { Rng } from '../../../simulation/Rng';
import type { WorldFocus } from '../../Renderer';
import { BoardSet } from './crowdBoards';
import { Passengers, type ChairFeed } from './crowdChairs';
import { CrowdRig, Sight, type Stage } from './crowdFigure';
import { StaffRig } from './crowdStaff';
import { RIDER_CLIPS, buildRiders } from './crowdRiders';
import { WALKER_CLIPS, buildWalkers } from './crowdWalkers';
import type { LiftDepartures } from './pinepeakLiftDepartures';
import type { LiftTraffic } from './pinepeakLiftTraffic';
import type { Stander, Stroller } from './pinepeakNodes';

/**
 * The other people of the mountain, built from the player's own rider
 * (skinned clones of the character GLB: same model, different jacket colours
 * and boards). Three kinds of life, all presentation only:
 *
 *   riders     come down the pistes, coast in, skate through the station's
 *              queue maze, sit down on a chair, ride up as cheap instanced
 *              figures and get off at the top (crowdRiders, crowdChairs);
 *   standers   hang around the fire, the terraces and the finish: they change
 *              what they are doing every few seconds, follow the player with
 *              their heads, wave and cheer a landed trick (crowdWalkers);
 *   strollers  walk between stops with their board in hand (crowdWalkers).
 *
 * This file only assembles them; who is where is decided by the pure modules
 * (pinepeakNodes, pinepeakLiftTraffic, pinepeakLiftDepartures, crowdIdle).
 */

export type { ChairFeed } from './crowdChairs';

export interface CrowdPlan {
  standers: readonly Stander[];
  strollers: readonly Stroller[];
  traffic: readonly LiftTraffic[];
  /** Top stations: who gets off the chairs and rides away. */
  departures: readonly LiftDepartures[];
}

export interface CrowdVisuals {
  group: THREE.Group;
  update(camera: THREE.Camera, focus: WorldFocus): void;
  /** The staff's own models arrived: the instructors and the guide wear them. */
  setStaff(template: THREE.Object3D): void;
  /** Swaps the placeholder slabs for the Blender deck (same poses/colours). */
  setBoardModel(board: THREE.Object3D): void;
  /** A trick was landed at (x, z): whoever saw it may throw their arms up. */
  cheer(x: number, z: number, size: number): void;
  dispose(): void;
}

/** One-shot gestures layered over whatever a figure is doing. */
const GESTURES = ['wave', 'cheer', 'clap'];
/** Longest frame the crowd catches up on (s): a stalled tab does not teleport it. */
const MAX_STEP_SEC = 0.1;

export function buildCrowd(
  template: THREE.Object3D,
  plan: CrowdPlan,
  groundY: (x: number, z: number) => number,
  chairs: (liftId: string) => ChairFeed | null,
  /** The crowd's own looks (crowd.glb), if they loaded: see CrowdRig. */
  looks: THREE.Object3D | null = null,
): CrowdVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-crowd';
  const disposables: Array<{ dispose(): void }> = [];

  const figureCount =
    plan.standers.length +
    plan.strollers.length +
    plan.traffic.reduce((n, t) => n + t.riders.length, 0) +
    plan.departures.reduce((n, d) => n + d.riders.length, 0);
  let slots = 0;
  const stage: Stage = {
    rig: new CrowdRig(template, [...RIDER_CLIPS, ...WALKER_CLIPS], GESTURES, looks),
    boards: new BoardSet(figureCount + Passengers.SLOTS, group, disposables),
    sight: new Sight(),
    rng: new Rng(0x5eed),
    groundY,
    frame: 0,
    slot: () => slots++,
  };
  const riders = buildRiders(stage, plan.traffic, plan.departures, chairs, group);
  const walkers = buildWalkers(stage, plan.standers, plan.strollers, group);
  const passengers = new Passengers(stage.rig, stage.boards, figureCount, group);

  let last = performance.now();
  return {
    group,
    update(camera, focus) {
      const now = performance.now();
      const dt = Math.min(MAX_STEP_SEC, (now - last) / 1000);
      last = now;
      stage.frame++;
      stage.sight.aim(camera);
      riders.update(dt, focus);
      walkers.update(dt, focus);
      passengers.draw(riders.lines, stage.sight, dt);
      stage.boards.flush();
    },
    setStaff(template) {
      const staff = new StaffRig(template, stage.rig, [...WALKER_CLIPS, ...GESTURES]);
      disposables.push(staff);
      walkers.setStaff(staff);
    },
    setBoardModel(board) {
      stage.boards.setModel(board);
    },
    cheer(x, z, size) {
      riders.cheer(x, z, size);
      walkers.cheer(x, z, size);
    },
    dispose() {
      stage.rig.dispose();
      passengers.dispose();
      for (const d of disposables) d.dispose();
      stage.boards.dispose();
      group.removeFromParent();
    },
  };
}
