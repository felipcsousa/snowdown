import type { MountainDefinition, RegionDefinition } from '../mountain/MountainDefinition';
import { pisteById, regionContains, regionContainsY } from '../mountain/MountainDefinition';
import type { PisteTracking } from '../mountain/PisteTrackingSystem';
import type { PlayerState } from '../state/PlayerState';
import type { RunState } from '../state/RunState';
import { RunRouteTracker, type RunRouteSegment } from './RunRoute';
import { createRunStats, CARVE_SKID_MAX, SKID_MIN, type RunStats } from './RunStats';

/** A finished (frozen) run, ready for the result overlay and the session. */
export interface CompletedRun {
  index: number;
  startTick: number;
  finishTick: number;
  elapsedTicks: number;
  stats: RunStats;
  route: RunRouteSegment[];
  routeDescription: string;
}

/**
 * Run state machine + per-tick stat accumulation (P7 §10–12). Runs inside
 * Simulation.step: everything is tick-based — never wall-clock. Stats freeze
 * at FINISHED; the player keeps riding physically (§11).
 */
export class RunSystem {
  /** Finished runs awaiting consumption by the app layer (session + overlay). */
  readonly completed: CompletedRun[] = [];

  private readonly startRegions: RegionDefinition[];
  private readonly finishRegions: RegionDefinition[];
  private readonly definition: MountainDefinition;
  private readonly route = new RunRouteTracker();
  private stats: RunStats = createRunStats();
  private lastX = 0;
  private lastY = 0;
  private lastZ = 0;

  constructor(definition: MountainDefinition) {
    this.definition = definition;
    this.startRegions = definition.regions.filter((region) => region.kind === 'run-start');
    this.finishRegions = definition.regions.filter((region) => region.kind === 'run-finish');
  }

  /**
   * @param run mutable RunState living in SimulationState (prev/curr share it
   *        logically; scalars are copied by copyState)
   * @param riding false while the transport owns the body (boarding hold, ON
   *        LIFT, disembark tick): stats/route pause — a chairlift is not a
   *        descent — but the run itself stays RUNNING so finishing after the
   *        dismount still works when geographically valid.
   */
  update(
    run: RunState,
    prev: Readonly<PlayerState>,
    curr: Readonly<PlayerState>,
    tracking: Readonly<PisteTracking>,
    tick: number,
    dt: number,
    riding = true,
  ): void {
    if (riding && run.status === 'RUNNING') {
      this.accumulate(run, prev, curr, dt);
      this.route.push(tracking);
    }

    if (run.status !== 'RUNNING' && this.insideAny(this.startRegions, curr)) {
      this.startRun(run, curr, tick, tracking);
      return;
    }
    if (run.status === 'RUNNING' && this.insideAny(this.finishRegions, curr)) {
      this.finishRun(run, tick);
    }
  }

  private startRun(
    run: RunState,
    curr: Readonly<PlayerState>,
    tick: number,
    tracking: Readonly<PisteTracking>,
  ): void {
    run.status = 'RUNNING';
    run.index += 1;
    run.startTick = tick;
    run.finishTick = 0;
    run.elapsedTicks = 0;
    this.stats = createRunStats();
    this.route.reset();
    this.route.push(tracking);
    this.lastX = curr.position.x;
    this.lastY = curr.position.y;
    this.lastZ = curr.position.z;
  }

  private accumulate(
    run: RunState,
    prev: Readonly<PlayerState>,
    curr: Readonly<PlayerState>,
    dt: number,
  ): void {
    const stats = this.stats;
    run.elapsedTicks += 1;
    stats.timeSec = run.elapsedTicks * dt;

    const dx = curr.position.x - this.lastX;
    const dy = curr.position.y - this.lastY;
    const dz = curr.position.z - this.lastZ;
    stats.distanceM += Math.hypot(dx, dy, dz);
    if (dy < 0) stats.verticalDropM -= dy;
    this.lastX = curr.position.x;
    this.lastY = curr.position.y;
    this.lastZ = curr.position.z;

    const speed = Math.hypot(curr.velocity.x, curr.velocity.y, curr.velocity.z);
    if (speed > stats.maxSpeedMs) stats.maxSpeedMs = speed;

    if (curr.grounded) {
      if (curr.board.skidRatio <= CARVE_SKID_MAX) stats.cleanCarveSec += dt;
      if (curr.board.skidRatio >= SKID_MIN) stats.skidSec += dt;
    } else {
      stats.airtimeSec += dt;
    }

    // Falls are observed from the rider condition FSM (P8): the tick a rider
    // transitions into FALLEN counts exactly once, here and nowhere else.
    if (curr.condition === 'FALLEN' && prev.condition !== 'FALLEN') stats.falls += 1;
  }

  private finishRun(run: RunState, tick: number): void {
    run.status = 'FINISHED';
    run.finishTick = tick;
    this.stats.avgSpeedMs = this.stats.timeSec > 0 ? this.stats.distanceM / this.stats.timeSec : 0;
    this.completed.push({
      index: run.index,
      startTick: run.startTick,
      finishTick: tick,
      elapsedTicks: run.elapsedTicks,
      stats: this.stats,
      route: [...this.route.getRoute()],
      routeDescription: this.route.describe(
        (id) => pisteById(this.definition, id)?.name ?? id.toUpperCase(),
      ),
    });
  }

  private insideAny(regions: RegionDefinition[], curr: Readonly<PlayerState>): boolean {
    const { x, y, z } = curr.position;
    // A trigger only fires on real contact: the rider must be grounded, or
    // (for regions that author an optional Y band) inside that band. Without
    // it, flying OVER the volume would start/finish a run from the air.
    return regions.some(
      (region) => regionContains(region, x, z) && (curr.grounded || regionContainsY(region, y)),
    );
  }
}
