import { RideGuide } from '../ui/RideGuide';
import type { RiderStance } from '../simulation/game/GameSession';
import type { Simulation } from '../simulation/Simulation';
import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import { LiftPath } from '../simulation/mountain/LiftPath';
import {
  GameSession,
  medalFor,
  type RecordStore,
  type RunResult,
  type ToastTone,
} from '../simulation/game/GameSession';
import { formatRunTime } from '../simulation/format';
import { GameHud } from '../ui/GameHud';
import { TrailMapOverlay, type TrailMapLegend } from '../ui/TrailMapOverlay';
import { buildGameHudModel } from '../ui/gameHudModel';
import type { Renderer } from '../render/Renderer';
import type { PinePeakBundle } from './pinepeakBundle';

/** Best run times per piste, persisted in the browser (best effort). */
function localRecordStore(): RecordStore {
  const key = (pisteId: string): string => `pinepeak.best.${pisteId}`;
  return {
    best(pisteId) {
      try {
        const raw = window.localStorage.getItem(key(pisteId));
        const value = raw === null ? NaN : Number(raw);
        return Number.isFinite(value) ? value : null;
      } catch {
        return null;
      }
    },
    save(pisteId, timeSec) {
      try {
        window.localStorage.setItem(key(pisteId), String(timeSec));
      } catch {
        // Storage unavailable (private mode): records live for the session only.
      }
    },
  };
}

export interface GameControllerDeps {
  container: HTMLElement;
  definition: MountainDefinition;
  renderer: Renderer;
  /** Game content of the active mountain; undefined on fixture worlds
   *  (the session still runs — unscored — so tricks/toasts keep working). */
  content: PinePeakBundle['game'];
  /** Rider's front foot (names frontside/backside spins). */
  stance?: RiderStance;
  onFeedback?: (tone: ToastTone) => void;
  onMapChange?: (open: boolean) => void;
}

/**
 * The game layer controller: owns the GameSession (scoring, combos, pickups,
 * records), the player HUD and the trail-map overlay. GameApp stays a pure
 * orchestrator — one update() per frame and one hook per finished run; every
 * gameplay rule lives in GameSession, every presentation rule in the views.
 */
export class GameController {
  private readonly hud: GameHud;
  private readonly guide: RideGuide;
  private readonly session: GameSession;
  private readonly records: RecordStore;
  private readonly trailMap: TrailMapOverlay | null = null;
  private readonly content: PinePeakBundle['game'];
  private readonly definition: MountainDefinition;
  private readonly renderer: Renderer;
  /** Legend rows for lifts don't change: computed once from the definition. */
  private readonly liftLegend: TrailMapLegend['lifts'];
  private lastRunIndex = 0;
  private readonly onFeedback: GameControllerDeps['onFeedback'];

  constructor(deps: GameControllerDeps) {
    const { definition, content } = deps;
    this.onFeedback = deps.onFeedback;
    this.definition = definition;
    this.content = content;
    this.renderer = deps.renderer;
    this.records = localRecordStore();
    this.session = new GameSession(content?.pistes ?? [], content?.tokens ?? [], this.records);
    // FS/BS depend on the front foot.
    if (deps.stance) this.session.setStance(deps.stance);
    // Start boards show the personal bests.
    this.renderer.setPisteRecords((id) => this.records.best(id));
    this.hud = new GameHud(deps.container);
    this.guide = new RideGuide(deps.container);
    this.liftLegend = definition.lifts.map((lift) => {
      const lengthM = new LiftPath(lift.path).totalLength;
      return {
        name: lift.name,
        lengthM,
        rideMin: lengthM / lift.speedMetersPerSecond / 60,
      };
    });
    if (content) {
      this.trailMap = new TrailMapOverlay(
        deps.container,
        () => content.trailMap(),
        () => this.trailMapLegend(),
        deps.onMapChange,
      );
    }
  }

  /** The HUD's contextual prompt element: the offer channel the touch
   *  controls' context button reads (null-safe there when no HUD exists). */
  get promptElement(): HTMLElement {
    return this.hud.promptElement;
  }

  /** Per-frame: drains tricks/pickups/run starts and draws the player HUD. */
  update(sim: Simulation, frameDeltaSec: number): void {
    const state = sim.state;
    for (const landing of sim.trickLandings) this.session.onTrickLanding(landing);
    sim.trickLandings.length = 0;
    const run = state.run;
    if (run.index !== this.lastRunIndex && run.status === 'RUNNING' && run.startRegionId) {
      this.lastRunIndex = run.index;
      this.session.onRunStarted(run.startRegionId);
      this.onFeedback?.('info');
    }
    this.session.update(state.player, frameDeltaSec, state.transport.status === 'RIDING');
    this.renderer.setCollectedTokens(this.session.collected);
    const runPiste =
      run.status === 'RUNNING' && run.startRegionId
        ? this.session.pisteByStart(run.startRegionId)
        : null;
    const model = buildGameHudModel({
      state,
      definition: this.definition,
      score: this.session.score,
      combo: this.session.combo,
      tokensGot: this.session.collected.size,
      tokensTotal: this.session.tokenTotal,
      runPiste,
      altitude: this.content?.altitude ?? { baseM: 0, scale: 1 },
    });
    this.hud.update(model);
    this.guide.update(sim.input, frameDeltaSec, !!model.prompt);
    const tones = new Set(this.session.toasts.map((toast) => toast.tone));
    // One sound per priority tier per frame; rewards never stack with pickups.
    const priority = ['medal', 'trick', 'fail', 'pickup'] as const;
    const tone = priority.find((t) => tones.has(t));
    if (tone && tone !== 'medal') this.onFeedback?.(tone);
    this.hud.pushToasts(this.session.toasts);
    this.session.toasts.length = 0;
    const p = state.player;
    this.trailMap?.update(p.position.x, p.position.z, Math.atan2(p.velocity.x, -p.velocity.z));
  }

  /** Finished run → medal/record/session score (result for the overlay). */
  onRunFinished(run: Parameters<GameSession['onRunFinished']>[0]): RunResult {
    const result = this.session.onRunFinished(run);
    // A new record repaints its start board.
    if (result.newRecord) this.renderer.setPisteRecords((id) => this.records.best(id));
    return result;
  }

  get mapOpen(): boolean {
    return this.trailMap?.isOpen ?? false;
  }
  toggleMap(): void {
    this.trailMap?.toggle();
  }
  closeMap(): void {
    if (this.trailMap?.isOpen) this.trailMap.toggle();
  }

  dispose(): void {
    this.hud.dispose();
    this.guide.dispose();
    this.trailMap?.dispose();
  }

  /** Legend rows for the trail map (records come from the same store). */
  private trailMapLegend(): TrailMapLegend {
    const content = this.content;
    return {
      pistes: (content?.pistes ?? []).map((info) => {
        const piste = this.definition.pistes.find((p) => p.id === info.id);
        const best = this.records.best(info.id);
        const stats = content?.pisteStats[info.id];
        const start = this.definition.regions.find(
          (region) => region.id === info.startRegionId,
        )?.position;
        const accessLift = start
          ? [...this.definition.lifts].sort((a, b) => {
              const distance = (lift: typeof a): number => {
                const top = lift.path.reduce(
                  (highest, point) => (point.y > highest.y ? point : highest),
                  lift.path[0]!,
                );
                return Math.hypot(top.x - start.x, top.z - start.z);
              };
              return distance(a) - distance(b);
            })[0]
          : null;
        return {
          name: info.name,
          start: start ? { x: start.x, z: start.z } : undefined,
          access: accessLift
            ? `Lift mais próximo da largada: ${accessLift.name}`
            : 'Passe pelo portal de largada para iniciar.',
          targets: `Ouro ${formatRunTime(info.medals[0])} · Prata ${formatRunTime(info.medals[1])} · Bronze ${formatRunTime(info.medals[2])}`,
          badge: piste?.difficulty ?? 'blue',
          lengthKm: (stats?.lengthM ?? 0) / 1000,
          avgDeg: stats?.avgDeg ?? 0,
          best: best === null ? null : formatRunTime(best),
          medal: best === null ? null : medalFor(best, info.medals),
        };
      }),
      lifts: this.liftLegend,
      score: this.session.score,
      flakes: `❄ ${this.session.collected.size}/${this.session.tokenTotal}`,
    };
  }
}
