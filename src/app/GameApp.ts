import { GamepadInput } from '../input/GamepadInput';
import { InputManager } from '../input/InputManager';
import { KeyboardInput } from '../input/KeyboardInput';
import { RapierPhysicsAdapter } from '../physics/RapierPhysicsAdapter';
import { Renderer } from '../render/Renderer';
import { WindAudio } from '../render/feedback/WindAudio';
import { SpeedLines } from '../render/feedback/SpeedLines';
import { detectImpact } from '../render/feedback/feedbackSettings';
import { PerformanceMonitor } from '../diagnostics/PerformanceMonitor';
import { DebugOverlay, type DebugRow } from '../diagnostics/DebugOverlay';
import { DebugControls } from '../diagnostics/DebugControls';
import { downloadTelemetryJson } from '../diagnostics/telemetryDownload';
import { Hud } from '../ui/Hud';
import { Minimap, type MinimapPath } from '../ui/Minimap';
import { ModeMenu } from '../ui/ModeMenu';
import { ResultOverlay } from '../ui/ResultOverlay';
import { formatRunTime } from '../ui/format';
import {
  DEFAULT_SEED,
  FIXED_DT,
  GRAVITY,
  MAX_FRAME_DELTA,
  MAX_SUBSTEPS,
  SIMULATION_HZ,
} from '../simulation/config';
import { Simulation } from '../simulation/Simulation';
import type { WorldSetup } from '../simulation/Simulation';
import { SimulationClock } from '../simulation/SimulationClock';
import { TelemetryRecorder } from '../simulation/telemetry/TelemetryRecorder';
import { desiredDirection, type InputSnapshot } from '../simulation/state/InputSnapshot';
import { buildGrayboxMountain } from '../simulation/mountain/graybox/grayboxMountain';
import {
  buildDreamPeaks,
  buildDreamTerrain,
  dreamHeight,
  type DreamMountainSource,
} from '../simulation/mountain/dream/dreamMountain';
import { buildDreamDressing } from '../render/mountain/dream/dreamLibrary';
import { bakeObstacleCollider, mergeObstacleColliders } from '../render/mountain/terrainProps';
import type { TrimeshDesc } from '../physics/PhysicsWorld';
import * as THREE from 'three';
import type { Group as ThreeGroup } from 'three';
import {
  regionById,
  regionContains,
  spawnById,
  type MountainDefinition,
  type RegionDefinition,
} from '../simulation/mountain/MountainDefinition';
import { createGrayboxMountainWorld } from '../simulation/mountain/graybox/grayboxWorld';
import { terrainHeightAt } from '../simulation/mountain/TerrainGrid';
import { createMeshMountainWorld } from '../simulation/mountain/loader/MeshMountainWorld';
import { MountainSession } from '../simulation/session/MountainSession';
import { classifyEdgeState, type EdgeStateLabel } from '../simulation/tuning/SnowboardTuning';
import { ASSIST_BY_MODE, type ControlMode } from '../simulation/controls/ControlTypes';
import { AssetManager } from '../assets/AssetManager';
import { dreamLibraryManifest } from '../assets/AssetManifest';
import {
  characterAssetManager,
  loadCharacterByPriority,
} from '../assets/characterFallback';
import { createSingleFlightLoader } from '../assets/singleFlight';
import { extractMeshTerrain, type MeshTerrain } from '../render/mountain/MeshTerrain';

/**
 * One ground-seated cylinder per interior lift tower (P11: towers are solid).
 * Cable path points carry +12 m clearance, so towers re-seat on the terrain
 * via the procedural height function (dream-only content).
 */
function bakeTowerColliders(definition: MountainDefinition): TrimeshDesc | null {
  const template = new THREE.CylinderGeometry(0.5, 0.7, 16, 8).toNonIndexed();
  const srcPos = template.attributes.position!;
  const vertsPerTower = srcPos.count;
  const towers: Array<{ x: number; z: number }> = [];
  for (const lift of definition.lifts) {
    for (let i = 1; i < lift.path.length - 1; i++) {
      const pt = lift.path[i]!;
      towers.push({ x: pt.x, z: pt.z });
    }
  }
  if (towers.length === 0) return null;
  const positions = new Float32Array(vertsPerTower * 3 * towers.length);
  const indices = new Uint32Array(vertsPerTower * towers.length);
  let v = 0;
  for (const tower of towers) {
    const baseY = dreamHeight(tower.x, tower.z);
    for (let i = 0; i < vertsPerTower; i++) {
      positions[v * 3] = srcPos.getX(i) + tower.x;
      positions[v * 3 + 1] = srcPos.getY(i) + baseY + 8;
      positions[v * 3 + 2] = srcPos.getZ(i) + tower.z;
      indices[v] = v;
      v++;
    }
  }
  template.dispose();
  return { positions, indices };
}

/** Boarding zones of ALL lifts (HUD prompt); empty when absent. */
function resolveBoardingZones(definition: MountainDefinition): RegionDefinition[] {  return definition.lifts
    .map((lift) => regionById(definition, lift.boardingRegionId))
    .filter((region): region is RegionDefinition => region !== null);
}

/** Single per-frame classification shared by HUD and debug overlay. */
function edgeLabelOf(player: {
  grounded: boolean;
  velocity: { x: number; y: number; z: number };
  board: { edgeAngleDeg: number; slipAngleDeg: number; skidRatio: number };
}): EdgeStateLabel {
  return classifyEdgeState(
    player.grounded,
    Math.hypot(player.velocity.x, player.velocity.z),
    Math.abs(player.board.edgeAngleDeg),
    player.board.slipAngleDeg,
    player.board.skidRatio,
  );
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
  private readonly debugOverlay: DebugOverlay;
  private readonly debugControls = new DebugControls();
  private readonly perf = new PerformanceMonitor();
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
   *  start share ONE operation per resource — concurrent double loads of the
   *  same GLB are impossible, and a rejected attempt clears the cache so a
   *  later call retries instead of replaying the failure forever. */
  private readonly dreamTerrainOnce = createSingleFlightLoader(
    async (): Promise<DreamMountainSource> => buildDreamTerrain(),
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
    this.debugOverlay = new DebugOverlay(container);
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
    if (!window.location.hash.includes('graybox')) {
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
    this.modeMenu?.dispose();
    this.modeMenu = null;
    try {
      await this.start(mode);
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

    this.physics = new RapierPhysicsAdapter(GRAVITY);
    this.renderer = new Renderer(this.container);
    this.resultOverlay = new ResultOverlay(this.container);

    // Character GLB loads in parallel with the mountain bundle; the priority
    // chain keeps the primitive fallback rider on total failure (avatar
    // contract is unaffected). The DREAM library shares the menu's
    // single-flight preload (P12.1 D) — never a second concurrent load.
    const characterLoad = this.loadCharacter();
    const dreamLibraryLoad = useGraybox ? null : this.dreamLibraryOnce();

    let worldSetup: WorldSetup;
    let definition: MountainDefinition;
    let graybox: ReturnType<typeof buildGrayboxMountain> | null = null;
    if (useGraybox) {
      graybox = buildGrayboxMountain({ cellSize: 5 });
      definition = graybox.definition;
      worldSetup = createGrayboxMountainWorld(graybox);
    } else {
      document.title = 'STG:dream-await-bundle';
      const bundle = await this.dreamTerrainOnce();
      document.title = 'STG:dream-extract';
      definition = bundle.definition;
      this.meshTerrain = extractMeshTerrain(
        bundle.scene, definition, { smoothGroom: false });
      document.title = 'STG:dream-await-library';
      const library = await (dreamLibraryLoad ?? Promise.resolve(null));
      document.title = 'STG:dream-dressing';
      let dressingCollider: TrimeshDesc | null = null;
      if (library) {
        const dressing = buildDreamDressing(library);
        dressing.updateMatrixWorld(true);
        dressingCollider = bakeObstacleCollider(dressing);
        this.renderer.addObject(dressing);
      }
      this.renderer.addObject(buildDreamPeaks());
      // Intermediate mist band (P11): closes the view in so the run reads as
      // high alpine; the overview key still pushes the fog out to 16 km.
      this.renderer.setFogRange(480, 5400);
      // Static obstacle colliders (P11, user call): props (pines, rocks,
      // fences) + village + one cylinder per interior lift tower.
      worldSetup = createMeshMountainWorld(
        this.meshTerrain.collider,
        spawnById(definition, 'spawn-summit-plaza')!.position,
        mergeObstacleColliders([
          this.meshTerrain.propsCollider,
          dressingCollider,
          bakeTowerColliders(definition),
        ]),
      );
    }
    // The El Colorado playable map was discarded (P11, user decision): the
    // dream showcase IS the game now and receives El Colorado's real piste
    // traces (PISTE_82/83/80 live on as Zorros/Pinguino/Mirador). The GLB,
    // manifests and elColorado test suites stay as the trace/reference source.
    this.boardingZones = resolveBoardingZones(definition);
    this.minimapPistes = definition.pistes.map((piste) => ({
      id: piste.id,
      points: piste.centerline.map((pt) => ({ x: pt.x, z: pt.z })),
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
      worldSetup,
      mountain: definition,
      controlMode: mode,
      assist: ASSIST_BY_MODE[mode],
    });
    this.controlMode = mode;
    document.title = 'STG:sim-built';

    const liftSystem = this.simulation.mountainSystems!.liftSystem;
    if (this.meshTerrain) {
      document.title = 'STG:mmw-enter';
      this.renderer.addMeshMountainWorld(this.meshTerrain, definition, (liftId) =>
        liftSystem.chairCount(liftId),
      );
      document.title = 'STG:mmw-done';
    } else {
      // Graybox fixture world — same mountain the simulation was built from.
      const mountain = graybox!;
      this.renderer.addMountainWorld(
        mountain.terrain,
        definition,
        (x, z) => terrainHeightAt(mountain.terrain, x, z),
        (liftId) => liftSystem.chairCount(liftId),
      );
    }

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
    };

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
      renderer.setCharacterModel(attach.model as ThreeGroup, attach);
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
        this.resultOverlay?.show(run);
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

    // --- UI ---
    this.edgeLabel = edgeLabelOf(this.simulation!.state.player);
    this.hud.update(this.hudData());
    if (this.debugOverlay.isVisible) {
      this.debugOverlay.update(this.debugRows());
    }
  };

  private edgeLabel: EdgeStateLabel = { label: 'GLIDE', tone: 'info' };

  /** Contextual center-bottom prompt (boarding, lift ride). */
  private promptText(): string {
    const state = this.simulation!.state;
    switch (state.transport.status) {
      case 'LIFT_BOARDING':
        return 'CHAIRLIFT · boarding…';
      case 'ON_LIFT':
        return `CHAIRLIFT · ${state.transport.speedScale}x · G speed · H skip to top`;
      case 'DISEMBARKING':
        return '';
      case 'RIDING': {
        const p = state.player.position;
        const inZone = this.boardingZones.some((zone) => regionContains(zone, p.x, p.z));
        return inZone ? 'CHAIRLIFT · press F to board' : '';
      }
    }
  }

  /** Boarding zones of all lifts, resolved once at start (HUD prompt). */
  private boardingZones: RegionDefinition[] = [];
  private meshTerrain: MeshTerrain | null = null;

  private hudData() {
    const state = this.simulation!.state;
    const p = state.player;
    const run = state.run;
    // Single run-time definition (P12.1 B): ridden ticks × fixedDt — the
    // same value RunStats.timeSec carries and the result overlay shows
    // (transport ticks never count; aborted runs show no time).
    const runSec =
      run.status === 'RUNNING' || run.status === 'FINISHED' ? run.elapsedTicks * FIXED_DT : 0;
    const pisteLine = state.piste.insideKnownPiste
      ? `${state.piste.currentPisteId?.toUpperCase()} · ${state.piste.distanceFromCenterline.toFixed(0)} m`
      : state.piste.nearestPisteId
        ? `OFF-PISTE · near ${state.piste.nearestPisteId.toUpperCase()} · ${state.piste.distanceFromCenterline.toFixed(0)} m`
        : 'OFF-PISTE';
    const speedKmh = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z) * 3.6;
    const runLine =
      run.status === 'IDLE'
        ? '—'
        : run.status === 'ABORTED'
          ? `#${run.index} · interrompida (lift)`
          : `#${run.index} · ${formatRunTime(runSec)}${run.status === 'FINISHED' ? ' ✓' : ''}`;
    return {
      fps: this.perf.fps,
      tick: state.tick,
      elapsedSec: state.tick * FIXED_DT,
      fixedDtMs: FIXED_DT * 1000,
      accumulatorMs: this.clock.accumulatorSec * 1000,
      alpha: this.clock.alpha,
      position: p.position,
      speedKmh,
      grounded: p.grounded,
      edgeState: this.edgeLabel.label,
      edgeStateTone: this.edgeLabel.tone,
      condition: p.condition,
      conditionTone: (p.condition === 'RIDING'
        ? 'good'
        : p.condition === 'RECOVERING'
          ? 'warn'
          : 'bad') as 'good' | 'warn' | 'bad' | 'info',
      mode: this.controlMode,
      pisteLine,
      runLine,
      prompt: this.promptText(),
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

  private debugRows(): DebugRow[] {
    const state = this.simulation!.state;
    const p = state.player;
    const info = this.renderer!.renderInfo.render;
    const speed = Math.hypot(p.velocity.x, p.velocity.y, p.velocity.z);
    const fmtVec = (v: { x: number; y: number; z: number }) =>
      `${v.x.toFixed(2)}, ${v.y.toFixed(2)}, ${v.z.toFixed(2)}`;
    const session = this.session.snapshot;

    return [
      { label: 'FPS', value: `${this.perf.fps}` },
      {
        label: 'FRAME TIME',
        value: `avg ${this.perf.frameMsAvg.toFixed(2)}ms / max ${this.perf.frameMsMax.toFixed(2)}ms`,
      },
      {
        label: 'TICK',
        value: `${state.tick} @ ${SIMULATION_HZ} Hz`,
      },
      {
        label: 'STEPS/FRAME',
        value: `${this.perf.lastSimSteps} (${this.perf.lastSimMs.toFixed(2)}ms)`,
      },
      { label: 'EDGE STATE', value: this.edgeLabel.label, tone: this.edgeLabel.tone },
      {
        label: 'MODE',
        value: `${this.controlMode.toUpperCase()} · stab ${this.simulation!.assist.turnStabilization.toFixed(2)}`,
      },
      {
        label: 'RUN',
        value: `${state.run.status} #${state.run.index} · ${state.run.elapsedTicks} ticks`,
      },
      {
        label: 'PISTE',
        value: `${state.piste.currentPisteId ?? 'off-piste'} · near ${state.piste.nearestPisteId ?? '—'} · ${Number.isFinite(state.piste.distanceFromCenterline) ? state.piste.distanceFromCenterline.toFixed(1) + ' m' : '∞'}`,
      },
      {
        label: 'TRANSPORT',
        value: `${state.transport.status}${state.transport.liftId ? ` · ${state.transport.liftId}` : ''} · ${state.transport.speedScale}x`,
      },
      {
        label: 'SESSION',
        value: `${session.runs.length} runs · ${session.liftsTaken.length} lifts · F2 debug map`,
      },
      {
        label: 'CAM',
        value: `${this.renderer!.cameraInfo.fovDeg.toFixed(1)}° fov · roll ${this.renderer!.cameraInfo.rollDeg.toFixed(1)}°`,
      },
      { label: 'FEEDBACK', value: this.debugControls.describeFeedback() },
      { label: 'VEL (m/s)', value: fmtVec(p.velocity) },
      { label: 'SPEED', value: `${(speed * 3.6).toFixed(1)} km/h (${speed.toFixed(2)} m/s)` },
      {
        label: 'BOARD HEAD',
        value: `${p.board.boardHeadingDeg.toFixed(0)}°`,
      },
      {
        label: 'VEL HEAD',
        value: `${p.board.velocityHeadingDeg.toFixed(0)}°`,
      },
      { label: 'SLIP', value: `${p.board.slipAngleDeg.toFixed(1)}°` },
      { label: 'GROUNDED', value: p.grounded ? 'sim' : 'não' },
      { label: 'RIDER', value: `${p.condition} · authority ${p.controlAuthority.toFixed(2)}` },
      { label: 'ROUGHNESS', value: p.surfaceRoughness.toFixed(2) },
      { label: 'SKATE CD', value: `${p.skateCooldownSec.toFixed(2)} s` },
      { label: 'GND NORMAL', value: fmtVec(p.groundNormal) },
      { label: 'GND POINT', value: fmtVec(p.groundPoint) },
      {
        label: 'DIST GND',
        value: Number.isFinite(p.distanceFromGround) ? `${p.distanceFromGround.toFixed(2)} m` : '∞',
      },
      { label: 'SLOPE', value: `${p.slopeAngleDeg.toFixed(1)}°` },
      {
        label: 'EDGE',
        value: `${p.board.edgeSide} ${p.board.edgeAngleDeg.toFixed(1)}° · pressão ${p.board.edgePressure.toFixed(2)}`,
      },
      { label: 'GRIP', value: `${p.board.grip.toFixed(2)}` },
      { label: 'SKID RATIO', value: p.board.skidRatio.toFixed(2) },
      {
        label: 'TURN RADIUS',
        value: p.board.turnRadius > 0 ? `${p.board.turnRadius.toFixed(1)} m` : '—',
      },
      { label: 'AIRTIME', value: `${p.airtimeSec.toFixed(2)} s` },
      { label: 'TELEMETRY', value: `${this.recorder.length} amostras · F9 exporta JSON` },
      { label: 'GIZMOS', value: `F4 · ${this.debugControls.describe()}` },
      {
        label: 'RENDER',
        value: `${info.calls} calls · ${info.triangles} tris · ${this.physics?.name ?? '—'}`,
      },
    ];
  }
}
