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
  /** Start gate that opened the run (identifies the piste raced). */
  startRegionId: string;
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
 *
 * P12.1 B: a run started at region S may only finish in the regions listed
 * in S.finishRegionIds (explicit association, validated at construction);
 * crossing any other run-finish leaves it RUNNING. Boarding a lift (any
 * transport-owned tick while RUNNING) ABORTS the run — transport is not
 * descent, and the aborted run never reaches `completed`.
 */
export class RunSystem {
  /** Finished runs awaiting consumption by the app layer (session + overlay). */
  readonly completed: CompletedRun[] = [];

  private readonly startRegions: RegionDefinition[];
  private readonly finishByStart = new Map<string, RegionDefinition[]>();
  private readonly definition: MountainDefinition;
  private readonly route = new RunRouteTracker();
  private stats: RunStats = createRunStats();
  /** Finish regions valid for the run in progress (set at startRun). */
  private activeFinishRegions: RegionDefinition[] = [];
  private lastX = 0;
  private lastY = 0;
  private lastZ = 0;

  constructor(definition: MountainDefinition) {
    this.definition = definition;
    this.startRegions = definition.regions.filter((region) => region.kind === 'run-start');
    const finishById = new Map(
      definition.regions
        .filter((region) => region.kind === 'run-finish')
        .map((region) => [region.id, region] as const),
    );
    for (const region of definition.regions) {
      if (region.kind !== 'run-start') continue;
      // `!ids` parece morto sob o union type, mas definitions podem vir de
      // fora do sistema de tipos (JSON): o erro descritivo é melhor que um
      // TypeError de `.length` em undefined.
      const ids = region.finishRegionIds;
      if (!ids || ids.length === 0) {
        throw new Error(
          `RunSystem: start region "${region.id}" sem finishRegionIds (associação explícita é obrigatória)`,
        );
      }
      const finishes: RegionDefinition[] = [];
      for (const id of ids) {
        const finish = finishById.get(id);
        if (!finish) {
          throw new Error(
            `RunSystem: start region "${region.id}" referencia chegada ausente "${id}"`,
          );
        }
        finishes.push(finish);
      }
      this.finishByStart.set(region.id, finishes);
    }
  }

  /**
   * @param run mutable RunState living in SimulationState (prev/curr share it
   *        logically; scalars are copied by copyState)
   * @param riding false while the transport owns the body (boarding hold, ON
   *        LIFT, disembark tick): a RUNNING run is ABORTED there — transport
   *        is not descent (P12.1 B). Aborted runs are not recorded; the next
   *        run starts by reaching a valid run-start again.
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
    if (!riding && run.status === 'RUNNING') {
      this.abortRun(run);
      return;
    }
    if (riding && run.status === 'RUNNING') {
      this.accumulate(run, prev, curr, dt);
      this.route.push(tracking);
    }

    // Starts need the body back (post-dismount): a start region overlapping a
    // boarding hold must not spawn a run the next lift tick would abort.
    if (riding && run.status !== 'RUNNING') {
      const startHit = this.findInside(this.startRegions, curr);
      if (startHit) {
        this.startRun(run, curr, tick, tracking, startHit);
        return;
      }
    }
    if (run.status === 'RUNNING' && this.findInside(this.activeFinishRegions, curr)) {
      this.finishRun(run, tick);
    }
  }

  private startRun(
    run: RunState,
    curr: Readonly<PlayerState>,
    tick: number,
    tracking: Readonly<PisteTracking>,
    startRegion: RegionDefinition,
  ): void {
    run.status = 'RUNNING';
    run.index += 1;
    run.startRegionId = startRegion.id;
    run.startTick = tick;
    run.finishTick = 0;
    run.elapsedTicks = 0;
    this.activeFinishRegions = this.finishByStart.get(startRegion.id) ?? [];
    this.stats = createRunStats();
    this.route.reset();
    this.route.push(tracking);
    this.lastX = curr.position.x;
    this.lastY = curr.position.y;
    this.lastZ = curr.position.z;
  }

  /**
   * The run ends WITHOUT being recorded: chairlift distance/vertical/speed
   * were never descent stats, and the disembark teleport must not feed the
   * distance integrator (lastX/Y/Z of a NEW run are seeded at its own start).
   * Stats freeze here like they do at FINISHED: the ridden ticks stay
   * readable (RunState contract), the run just never reaches `completed`.
   * Called from exactly two places: update() itself, on the first
   * transport-owned tick of a RUNNING run (P12.1 B), and — the one external
   * caller — Simulation.warpTo, when the rider is put back at a start to
   * retry a piste (the retry must not leave a run open across the mountain).
   */
  abortRun(run: RunState): void {
    run.status = 'ABORTED';
    run.startRegionId = null;
    this.activeFinishRegions = [];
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
      startRegionId: run.startRegionId ?? '',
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

  private findInside(
    regions: readonly RegionDefinition[],
    curr: Readonly<PlayerState>,
  ): RegionDefinition | null {
    const { x, y, z } = curr.position;
    // A trigger only fires on real contact: the rider must be grounded, or
    // (for regions that author an optional Y band) inside that band. Without
    // it, flying OVER the volume would start/finish a run from the air.
    for (const region of regions) {
      if (regionContains(region, x, z) && (curr.grounded || regionContainsY(region, y))) {
        return region;
      }
    }
    return null;
  }
}
