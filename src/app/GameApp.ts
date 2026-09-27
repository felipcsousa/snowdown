import { GamepadInput } from '../input/GamepadInput';
import { InputManager } from '../input/InputManager';
import { KeyboardInput } from '../input/KeyboardInput';
import { RapierPhysicsAdapter } from '../physics/RapierPhysicsAdapter';
import { Renderer } from '../render/Renderer';
import { WindAudio } from '../render/feedback/WindAudio';
import { SpeedLines } from '../render/feedback/SpeedLines';
import { detectImpact } from '../render/feedback/feedbackSettings';
import { PerformanceMonitor } from '../diagnostics/PerformanceMonitor';
import { DebugOverlay } from '../diagnostics/DebugOverlay';
import { DebugControls } from '../diagnostics/DebugControls';
import { MotionAuditor } from '../diagnostics/MotionAuditor';
import { downloadTelemetryJson } from '../diagnostics/telemetryDownload';
import { Hud } from '../ui/Hud';
import { Minimap, type MinimapPath } from '../ui/Minimap';
import { ModeMenu } from '../ui/ModeMenu';
import { ResultOverlay } from '../ui/ResultOverlay';
import {
  DEFAULT_SEED,
  FIXED_DT,
  GRAVITY,
  MAX_FRAME_DELTA,
  MAX_SUBSTEPS,
  SIMULATION_HZ,
} from '../simulation/config';
import { Simulation } from '../simulation/Simulation';
import { SimulationClock } from '../simulation/SimulationClock';
import { TelemetryRecorder } from '../simulation/telemetry/TelemetryRecorder';
import { desiredDirection, type InputSnapshot } from '../simulation/state/InputSnapshot';
import type { DreamMountainSource } from '../simulation/mountain/dream/dreamMountain';
import type { Group as ThreeGroup } from 'three';
import {
  regionById,
  type MountainDefinition,
  type RegionDefinition,
} from '../simulation/mountain/MountainDefinition';
import {
  buildDebugRows,
  buildHudData,
  type HudViewContext,
} from '../ui/hudViewModel';
import { buildGrayboxBundle } from './grayboxBundle';
import { buildDreamBundle, loadDreamMountainSource } from './dreamBundle';
import { buildPinePeakBundle } from './pinepeakBundle';
import type { MountainBundle } from './mountainBundle';
import { GameSession, type RecordStore } from '../simulation/game/GameSession';
import { GameHud } from '../ui/GameHud';
import { formatRunTime } from '../ui/format';
import { TrailMapOverlay, type TrailMapLegend } from '../ui/TrailMapOverlay';
import { medalFor } from '../simulation/game/GameSession';
import { buildGameHudModel } from '../ui/gameHudModel';
import { regionContains } from '../simulation/mountain/MountainDefinition';
import { MountainSession } from '../simulation/session/MountainSession';
import { ASSIST_BY_MODE, type ControlMode } from '../simulation/controls/ControlTypes';
import { AssetManager } from '../assets/AssetManager';
import { dreamLibraryManifest } from '../assets/AssetManifest';
import {
  characterAssetManager,
  loadCharacterByPriority,
} from '../assets/characterFallback';
import { createSingleFlightLoader } from '../assets/singleFlight';

const DIFFICULTY_CSS: Record<string, string> = {
  green: '#2fae4e',
  blue: '#1f6fe0',
  red: '#e0312b',
  black: '#16181c',
  orange: '#f28a12',
};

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

/** Boarding zones of ALL lifts (HUD prompt); empty when absent. */
function resolveBoardingZones(definition: MountainDefinition): RegionDefinition[] {  return definition.lifts
    .map((lift) => regionById(definition, lift.boardingRegionId))
    .filter((region): region is RegionDefinition => region !== null);
}

/**
 * Wires all layers and runs the main loop:
 *
 *   frameDelta → SimulationClock.accumulate()
 *   while pending: Simulation.step(fixedDt) → telemetry
 *   alpha = accumulator / fixedDt → Renderer.render(prev, curr, alpha)
 *
 * P7: ONE continuous mountain world. Runs start/finish via regions; between
 * runs the player physically rides to the lift and back up — no menu, no
 * scene swap, no teleport. The GameApp owns composition; it contains no
 * gameplay rules itself.
 */
export class GameApp {
  private readonly hud: Hud;
  private readonly gameHud: GameHud;
  private trailMap: TrailMapOverlay | null = null;
  private game: GameSession | null = null;
  private gameContent: MountainBundle['game'] | null = null;
  private lastRunIndex = 0;
  private runPisteStart: string | null = null;
  private definition: MountainDefinition | null = null;
  private readonly debugOverlay: DebugOverlay;
  private readonly debugControls = new DebugControls();
  private readonly perf = new PerformanceMonitor();
  /** P12.5 motion audit — constructed ONLY with `#motionAudit` in the hash;
   *  null in every other session (zero production cost). */
  private readonly motionAudit: MotionAuditor | null;
  private readonly recorder = new TelemetryRecorder({
    scenario: 'live',
    seed: DEFAULT_SEED,
    hz: SIMULATION_HZ,
  });
  private readonly session = new MountainSession();
  private resultOverlay: ResultOverlay | null = null;

  private physics: RapierPhysicsAdapter | null = null;
  private readonly clock = new SimulationClock({
    fixedDt: FIXED_DT,
    maxSubSteps: MAX_SUBSTEPS,
    maxFrameDelta: MAX_FRAME_DELTA,
  });

  private simulation: Simulation | null = null;
  private renderer: Renderer | null = null;
  private controlMode: ControlMode = 'simple';
  private readonly wind = new WindAudio();
  private speedLines: SpeedLines | null = null;
  private input: InputManager | null = null;
  private lastInput: InputSnapshot | null = null;
  private minimap: Minimap | null = null;
  private minimapPistes: MinimapPath[] = [];
  private minimapLifts: MinimapPath[] = [];
  /** Decaying pulse (0..1) that drives the rider's skate-push pose morph. */
  private skatePulse = 0;

  private rafHandle = 0;
  private lastFrameMs = 0;
  private disposed = false;

  private modeMenu: ModeMenu | null = null;
  private runStarted = false;
  /** DREAM preload, single-flight (P12.1 D): the menu warm-up and the game
   *  start share ONE operation per resource — concurrent double loads of
   *  the same GLB are impossible, and a rejected attempt clears the cache so
   *  a later call retries instead of replaying the failure forever. P12.2:
   *  the source is the Blender-authored GLB bundle (loadDreamMountainSource). */
  private readonly dreamTerrainOnce = createSingleFlightLoader(
    async (): Promise<DreamMountainSource> => loadDreamMountainSource(),
  );
  private readonly dreamLibraryOnce = createSingleFlightLoader(
    (): Promise<ThreeGroup> => this.loadDreamLibrary(),
  );
  private readonly onRestartKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyR' && this.runStarted) {
      // Escape explícito de dev para trocar de modo; o loop da montanha
      // NUNCA passa por aqui (P7 §14/§31). O reload preserva o hash do mapa.
      location.reload();
    }
  };

  private readonly onVisibilityChange = (): void => {
    // A hidden tab stops rAF; on thaw the clock would still hold up to
    // maxFrameDelta of stale wall time. reset() discards it so the sim does
    // not burst-step through the past. maxSubSteps=5 already caps overload
    // throughput at 5×60 Hz = 300 ticks/s (sim slows instead of catching up),
    // but a focus gap should not spend that budget replaying hidden time.
    if (document.hidden) this.clock.reset();
  };

  constructor(private readonly container: HTMLElement) {
    this.hud = new Hud(container);
    this.gameHud = new GameHud(container);
    if (window.location.hash.includes('debug')) document.body.classList.add('debug-hud');
    this.debugOverlay = new DebugOverlay(container);
    this.motionAudit = window.location.hash.includes('motionAudit')
      ? new MotionAuditor(container)
      : null;
    this.debugControls.onExportTelemetry = () => downloadTelemetryJson(this.recorder);
    window.addEventListener('keydown', this.onRestartKey);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  /** Pre-run mode selection. The lock is structural: the run's Simulation is
   *  built with the chosen mode and nothing can change it mid-run. */
  showModeMenu(): void {
    // Warm up the default map while the user reads the menu (P11). The
    // graybox fixture path skips it — its content differs entirely. The
    // same single-flight operation serves the later game start (P12.1 D).
    if (window.location.hash.includes('dream')) {
      void this.dreamTerrainOnce().catch((error: unknown) => {
        console.warn('GameApp: dream terrain warm-up falhou (tenta de novo no Play)', error);
      });
      void this.dreamLibraryOnce().catch((error: unknown) => {
        console.warn('GameApp: dream library warm-up falhou (tenta de novo no Play)', error);
      });
    }
    this.modeMenu = new ModeMenu(this.container, (mode) => void this.beginRun(mode));
  }

  async beginRun(mode: ControlMode): Promise<void> {
    if (this.runStarted) return;
    this.runStarted = true;
    try {
      await this.start(mode);
      // The title screen covers the world bake; it fades once we can ride.
      this.modeMenu?.dispose();
      this.modeMenu = null;
    } catch (error) {
      document.title = 'STG-ERR: ' + String(error && (error as Error).message || error).slice(0, 120);
      throw error;
    }
  }

  private async start(mode: ControlMode): Promise<void> {
    document.title = 'STG:enter';
    // ONE mountain, ONE world space, ONE terrain (P7 §1). Built once; every
    // system consumes it as data. The DREAM showcase is THE game (P11) and
    // carries El Colorado's real piste traces; `#graybox` keeps the old
    // fixture for regression.
    const useGraybox = window.location.hash.includes('graybox');
    const useDream = window.location.hash.includes('dream');

    this.physics = new RapierPhysicsAdapter(GRAVITY);
    this.renderer = new Renderer(this.container);
    this.resultOverlay = new ResultOverlay(this.container);

    // Character GLB loads in parallel with the mountain bundle; the priority
    // chain keeps the primitive fallback rider on total failure (avatar
    // contract is unaffected).
    const characterLoad = this.loadCharacter();

    // ONE mountain behind ONE interface (P12.1 C1): the flavor builders own
    // terrain extraction, dressing, obstacle colliders and fog — the app
    // layer never assembles a mountain by hand. The DREAM bundle shares the
    // menu's single-flight preloads (P12.1 D) — never a second load.
    // The El Colorado playable map was discarded (P11, user decision): the
    // dream showcase IS the game and carries El Colorado's real piste traces
    // (PISTE_82/83/80 live on as Zorros/Pinguino/Mirador); `#graybox` keeps
    // the fixture for regression.
    const bundle = useGraybox
      ? buildGrayboxBundle()
      : !useDream
        ? buildPinePeakBundle()
        : await buildDreamBundle({
            terrain: this.dreamTerrainOnce(),
            library: this.dreamLibraryOnce(),
            onStage: (label) => {
              document.title = label;
            },
          });
    const definition = bundle.definition;

    this.boardingZones = resolveBoardingZones(definition);
    this.definition = definition;
    this.gameContent = bundle.game ?? null;
    this.game = new GameSession(
      bundle.game?.pistes ?? [],
      bundle.game?.tokens ?? [],
      localRecordStore(),
    );
    this.minimapPistes = definition.pistes.map((piste) => ({
      id: piste.id,
      points: piste.centerline.map((pt) => ({ x: pt.x, z: pt.z })),
      color: DIFFICULTY_CSS[piste.difficulty],
    }));
    this.minimapLifts = definition.lifts.map((lift) => ({
      id: lift.id,
      points: lift.path.map((pt) => ({ x: pt.x, z: pt.z })),
    }));
    document.title = 'STG:world-setup';

    await this.physics.init();
    document.title = 'STG:physics-init';
    this.simulation = new Simulation({
      physics: this.physics,
      seed: DEFAULT_SEED,
      worldSetup: bundle.worldSetup,
      mountain: definition,
      controlMode: mode,
      assist: ASSIST_BY_MODE[mode],
    });
    this.controlMode = mode;
    document.title = 'STG:sim-built';

    const liftSystem = this.simulation.mountainSystems!.liftSystem;
    document.title = 'STG:renderer-attach';
    bundle.attach(this.renderer, (liftId) => liftSystem.chairCount(liftId));

    this.renderer.setCollisionProbe((origin, dir, maxDist) => {
      const hit = this.physics?.raycast(origin, dir, maxDist, this.simulation?.playerBody);
      return hit ? hit.distance : null;
    });
    document.title = 'STG:renderer-world';
    await characterLoad;
    document.title = 'STG:character';
    this.speedLines = new SpeedLines(this.container);
    this.wind.ensureStarted();
    document.title = 'STG:audio';
    this.input = new InputManager([new KeyboardInput(window), new GamepadInput(navigator)]);
    this.minimap = new Minimap(this.container);
    this.minimap.setLandmarks(bundle.game?.landmarks ?? []);
    const game = bundle.game;
    if (game) {
      this.trailMap = new TrailMapOverlay(
        this.container,
        () => game.trailMap(),
        () => this.trailMapLegend(),
      );
    }
    document.title = 'STG:input';

    // Hook de debug/validação (nunca usado pelo gameplay): inspeção do estado,
    // bombeamento de input sintético e teleportes de inspeção nos testes.
    (window as unknown as Record<string, unknown>).__snowdown = {
      simulation: this.simulation,
      input: this.input,
      physics: this.physics,
      renderer: this.renderer,
      minimap: this.minimap,
      minimapPaths: { pistes: this.minimapPistes, lifts: this.minimapLifts },
      definition,
    };
    this.motionAudit?.attach({
      simulation: this.simulation,
      physics: this.physics,
      renderer: this.renderer,
      clock: this.clock,
    });

    this.lastFrameMs = performance.now();
    this.rafHandle = requestAnimationFrame(this.frame);
  }

  /** Character GLB via the priority chain (P12.1 D): prefers the rigged
   *  model, fetches alternatives ONLY on failure, keeps the primitive avatar
   *  when nothing loads. */
  private async loadCharacter(): Promise<void> {
    // Capture the renderer this load belongs to; dispose() during the await
    // must not race the attach (nowhere to attach → nothing to do).
    const renderer = this.renderer;
    if (!renderer) return;
    const attach = await loadCharacterByPriority(characterAssetManager());
    if (attach) {
      renderer.setCharacterModel(attach.model, attach);
    }
  }

  /** Loads the Blender-authored dream template library (r9 hybrid pipeline). */
  private async loadDreamLibrary(): Promise<ThreeGroup> {
    const assets = new AssetManager(dreamLibraryManifest);
    await assets.loadAll();
    return assets.get('dream-library') as ThreeGroup;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafHandle);
    window.removeEventListener('keydown', this.onRestartKey);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.modeMenu?.dispose();
    this.resultOverlay?.dispose();
    this.debugControls.dispose();
    this.wind.dispose();
    this.speedLines?.dispose();
    this.input?.dispose();
    this.renderer?.dispose();
    this.hud.dispose();
    this.gameHud.dispose();
    this.trailMap?.dispose();
    this.debugOverlay.dispose();
    this.physics?.dispose();
  }

  private readonly frame = (nowMs: number): void => {
    if (this.disposed || !this.simulation || !this.renderer || !this.input) return;
    this.rafHandle = requestAnimationFrame(this.frame);

    const frameDeltaSec = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    this.perf.beginFrame(nowMs);

    // --- Simulation (fixed timestep) ---
    const simStart = performance.now();
    const inputSnapshot = this.input.sample(frameDeltaSec);
    this.lastInput = inputSnapshot;
    this.simulation.applyInput(inputSnapshot);

    this.clock.accumulate(frameDeltaSec);
    let steps = 0;
    while (this.clock.hasPendingSteps()) {
      this.simulation.step();
      this.recorder.record(this.simulation.state);
      this.clock.consumeStep();
      steps += 1;
    }
    this.perf.reportSim(performance.now() - simStart, steps);

    // --- Mountain session: drain completed runs / lift rides ---
    const mountain = this.simulation.mountainSystems;
    if (mountain) {
      const { runSystem, liftSystem } = mountain;
      for (const run of runSystem.completed) {
        this.session.recordRun(run);
        const result = this.game?.onRunFinished(run);
        this.resultOverlay?.show(run, result);
      }
      runSystem.completed.length = 0;
      for (const ride of liftSystem.completedRides) {
        this.session.recordLift(ride.liftId);
      }
      liftSystem.completedRides.length = 0;
      for (const liftId of liftSystem.liftIds()) {
        this.renderer.updateLiftChairs(liftId, liftSystem.chairPoses(liftId));
      }
    }
    this.renderer.setMountainDebugView(this.debugControls.mountainViewEnabled);
    this.renderer.setOverviewCamera(this.debugControls.overviewEnabled);

    // --- Render (interpolated + optional debug gizmos) ---
    const renderStart = performance.now();
    this.renderer.setDebugGizmoState(
      this.debugControls.gizmosEnabled,
      this.debugControls.gizmoToggles,
    );
    const input = this.simulation.input;
    this.skatePulse = Math.max(0, this.skatePulse - frameDeltaSec * 1.8);
    if (input.skatePressed) this.skatePulse = 1;
    this.renderer.render(
      this.simulation.previousState,
      this.simulation.state,
      this.clock.alpha,
      frameDeltaSec,
      { debug: this.debugControls.gizmosEnabled ? this.gizmoData() : undefined },
      { brake: input.brake, skate: this.skatePulse },
    );
    const playerNow = this.simulation.state.player;
    this.minimap?.update(
      {
        x: playerNow.position.x,
        z: playerNow.position.z,
        heading: Math.atan2(playerNow.velocity.x, -playerNow.velocity.z),
      },
      this.minimapPistes,
      this.minimapLifts,
    );
    this.perf.reportRender(performance.now() - renderStart);
    this.perf.endFrame(frameDeltaSec * 1000);

    // --- Motion feedback (data-driven, all toggleable) ---
    const player = this.simulation.state.player;
    const speedKmh = Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z) * 3.6;
    const impact = detectImpact(this.simulation.previousState.player, player);
    if (impact) {
      // ONE dispatch per effect: addImpact drives the shake, addLandingDip the
      // dip — the old double addImpact double-counted both channels.
      if (this.debugControls.feedback.shake) {
        this.renderer.addImpact(impact.verticalSpeedMs);
      }
      if (this.debugControls.feedback.landingImpulse) {
        this.renderer.addLandingDip(impact.verticalSpeedMs);
      }
      this.wind.thump(this.debugControls.feedback.wind, impact.verticalSpeedMs);
    }
    this.wind.update(this.debugControls.feedback.wind, speedKmh);
    this.speedLines?.update(this.debugControls.feedback.speedLines, speedKmh, frameDeltaSec);

    // --- Game layer: tricks, pickups, run starts, player HUD ---
    this.updateGame(frameDeltaSec);

    // --- UI ---
    const hudCtx = this.hudViewContext();
    this.hud.update(buildHudData(hudCtx));
    if (this.debugOverlay.isVisible) {
      this.debugOverlay.update(buildDebugRows(hudCtx));
    }
    this.motionAudit?.frame(nowMs, this.simulation, this.clock, this.renderer, steps, frameDeltaSec);
  };

  /** Feeds the game session (scoring/pickups) and draws the player HUD. */
  private updateGame(frameDeltaSec: number): void {
    const sim = this.simulation!;
    const game = this.game;
    const definition = this.definition;
    if (!game || !definition) return;
    const state = sim.state;
    for (const landing of sim.trickLandings) game.onTrickLanding(landing);
    sim.trickLandings.length = 0;
    if (state.run.index !== this.lastRunIndex && state.run.status === 'RUNNING') {
      this.lastRunIndex = state.run.index;
      const p = state.player.position;
      const start = definition.regions.find(
        (r) => r.kind === 'run-start' && regionContains({ ...r, radius: r.radius + 25 }, p.x, p.z),
      );
      this.runPisteStart = start?.id ?? null;
      if (start) game.onRunStarted(start.id);
    }
    game.update(state.player, frameDeltaSec, state.transport.status === 'RIDING');
    this.renderer!.setCollectedTokens(game.collected);
    const content = this.gameContent;
    this.gameHud.update(
      buildGameHudModel({
        state,
        definition,
        score: game.score,
        combo: game.combo,
        tokensGot: game.collected.size,
        tokensTotal: game.tokenTotal,
        runPiste: this.runPisteStart ? game.pisteByStart(this.runPisteStart) : null,
        altitude: content?.altitude ?? { baseM: 0, scale: 1 },
      }),
    );
    this.gameHud.pushToasts(game.toasts);
    game.toasts.length = 0;
    const p = state.player;
    this.trailMap?.update(p.position.x, p.position.z, Math.atan2(p.velocity.x, -p.velocity.z));
  }

  /** Legend rows for the trail map (records come from the same store). */
  private trailMapLegend(): TrailMapLegend {
    const definition = this.definition!;
    const content = this.gameContent;
    const records = localRecordStore();
    return {
      pistes: (content?.pistes ?? []).map((info) => {
        const piste = definition.pistes.find((p) => p.id === info.id);
        const best = records.best(info.id);
        const stats = content?.pisteStats[info.id];
        return {
          name: info.name,
          badge: piste?.difficulty ?? 'blue',
          lengthKm: (stats?.lengthM ?? 0) / 1000,
          avgDeg: stats?.avgDeg ?? 0,
          best: best === null ? null : formatRunTime(best),
          medal: best === null ? null : medalFor(best, info.medals),
        };
      }),
      lifts: definition.lifts.map((lift) => {
        let length = 0;
        for (let i = 1; i < lift.path.length; i++) {
          const a = lift.path[i - 1]!;
          const b = lift.path[i]!;
          length += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        }
        return { name: lift.name, lengthM: length, rideMin: length / lift.speedMetersPerSecond / 60 };
      }),
      score: this.game?.score ?? 0,
      flakes: `❄ ${this.game?.collected.size ?? 0}/${this.game?.tokenTotal ?? 0}`,
    };
  }

  /** Boarding zones of all lifts, resolved once at start (HUD prompt). */
  private boardingZones: RegionDefinition[] = [];

  /** Plain-data snapshot handed to the pure HUD view-model (its interface
   *  is the test surface — see src/ui/hudViewModel.test.ts). */
  private hudViewContext(): HudViewContext {
    const renderer = this.renderer!;
    return {
      state: this.simulation!.state,
      session: this.session.snapshot,
      perf: {
        fps: this.perf.fps,
        frameMsAvg: this.perf.frameMsAvg,
        frameMsMax: this.perf.frameMsMax,
        lastSimSteps: this.perf.lastSimSteps,
        lastSimMs: this.perf.lastSimMs,
      },
      clock: { alpha: this.clock.alpha, accumulatorSec: this.clock.accumulatorSec },
      controlMode: this.controlMode,
      assistTurnStabilization: this.simulation!.assist.turnStabilization,
      boardingZones: this.boardingZones,
      renderInfo: {
        calls: renderer.renderInfo.render.calls,
        triangles: renderer.renderInfo.render.triangles,
      },
      camera: { fovDeg: renderer.cameraInfo.fovDeg, rollDeg: renderer.cameraInfo.rollDeg },
      physicsName: this.physics?.name ?? null,
      telemetrySamples: this.recorder.length,
      feedbackDescription: this.debugControls.describeFeedback(),
      gizmosDescription: this.debugControls.describe(),
    };
  }

  private gizmoData() {
    const player = this.simulation!.state.player;
    return {
      velocity: player.velocity,
      groundNormal: player.grounded ? player.groundNormal : null,
      forward: player.boardForward,
      lateral: player.boardLateral,
      steering: this.lastInput ? desiredDirection(this.lastInput) : null,
    };
  }
}
