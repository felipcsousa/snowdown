import { GamepadInput } from '../input/GamepadInput';
import { InputManager } from '../input/InputManager';
import { KeyboardInput } from '../input/KeyboardInput';
import type { Group as ThreeGroup } from 'three';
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
  regionById,
  regionContains,
  spawnById,
  type MountainDefinition,
  type RegionDefinition,
} from '../simulation/mountain/MountainDefinition';
import { createGrayboxMountainWorld } from '../simulation/mountain/graybox/grayboxWorld';
import { terrainHeightAt } from '../simulation/mountain/TerrainGrid';
import { buildMountainDefinition } from '../simulation/mountain/loader/MountainLoader';
import { createMeshMountainWorld } from '../simulation/mountain/loader/MeshMountainWorld';
import type {
  GameplaySourceFile,
  LiftsSourceFile,
  PistesSourceFile,
} from '../simulation/mountain/loader/MountainSourceData';
import { MountainSession } from '../simulation/session/MountainSession';
import { classifyEdgeState, type EdgeStateLabel } from '../simulation/tuning/SnowboardTuning';
import { ASSIST_BY_MODE, type ControlMode } from '../simulation/controls/ControlTypes';
import { AssetManager, type JsonAsset } from '../assets/AssetManager';
import { characterManifest, elColoradoManifest } from '../assets/AssetManifest';
import { extractMeshTerrain, type MeshTerrain } from '../render/mountain/MeshTerrain';

/** Boarding zones of ALL lifts (HUD prompt); empty when absent. */
function resolveBoardingZones(definition: MountainDefinition): RegionDefinition[] {
  return definition.lifts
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

  private rafHandle = 0;
  private lastFrameMs = 0;
  private disposed = false;

  private modeMenu: ModeMenu | null = null;
  private runStarted = false;
  private readonly onRestartKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyR' && this.runStarted) {
      // Escape explícito de dev para trocar de modo; o loop da montanha
      // NUNCA passa por aqui (P7 §14/§31).
      location.hash = '';
      location.reload();
    }
  };

  constructor(private readonly container: HTMLElement) {
    this.hud = new Hud(container);
    this.debugOverlay = new DebugOverlay(container);
    this.debugControls.onExportTelemetry = () => downloadTelemetryJson(this.recorder);
    window.addEventListener('keydown', this.onRestartKey);
  }

  /** Pre-run mode selection. The lock is structural: the run's Simulation is
   *  built with the chosen mode and nothing can change it mid-run. */
  showModeMenu(): void {
    this.modeMenu = new ModeMenu(this.container, (mode) => void this.beginRun(mode));
  }

  async beginRun(mode: ControlMode): Promise<void> {
    if (this.runStarted) return;
    this.runStarted = true;
    this.modeMenu?.dispose();
    this.modeMenu = null;
    await this.start(mode);
  }

  private async start(mode: ControlMode): Promise<void> {
    // ONE mountain, ONE world space, ONE terrain (P7 §1). Built once; every
    // system consumes it as data. Default content is the Blender-authored El
    // Colorado blockout (P9); `#graybox` keeps the old fixture for regression.
    const useGraybox = window.location.hash.includes('graybox');

    this.physics = new RapierPhysicsAdapter(GRAVITY);
    this.renderer = new Renderer(this.container);
    this.resultOverlay = new ResultOverlay(this.container);

    // Character GLB loads in parallel with the mountain bundle; on failure the
    // primitive fallback rider stays (avatar contract is unaffected).
    const characterLoad = this.loadCharacter();

    let worldSetup: WorldSetup;
    let definition: MountainDefinition;
    if (useGraybox) {
      const mountain = buildGrayboxMountain({ cellSize: 5 });
      definition = mountain.definition;
      worldSetup = createGrayboxMountainWorld(mountain);
    } else {
      const bundle = await this.loadElColorado();
      definition = bundle.definition;
      worldSetup = createMeshMountainWorld(
        bundle.terrain.collider,
        spawnById(definition, 'spawn-summit-plaza')!.position,
      );
    }
    this.boardingZones = resolveBoardingZones(definition);

    await this.physics.init();
    this.simulation = new Simulation({
      physics: this.physics,
      seed: DEFAULT_SEED,
      worldSetup,
      mountain: definition,
      controlMode: mode,
      assist: ASSIST_BY_MODE[mode],
    });
    this.controlMode = mode;

    const liftSystem = this.simulation.mountainSystems!.liftSystem;
    if (this.meshTerrain) {
      this.renderer.addMeshMountainWorld(this.meshTerrain, definition, (liftId) =>
        liftSystem.chairCount(liftId),
      );
    } else {
      const mountain = buildGrayboxMountain({ cellSize: 5 });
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
    await characterLoad;
    this.speedLines = new SpeedLines(this.container);
    this.wind.ensureStarted();

    this.input = new InputManager([new KeyboardInput(window), new GamepadInput(navigator)]);

    // Hook de debug/validação (nunca usado pelo gameplay): inspeção do estado,
    // bombeamento de input sintético e teleportes de inspeção nos testes.
    (window as unknown as Record<string, unknown>).__snowdown = {
      simulation: this.simulation,
      input: this.input,
      physics: this.physics,
      renderer: this.renderer,
    };

    this.lastFrameMs = performance.now();
    this.rafHandle = requestAnimationFrame(this.frame);
  }

  /** Loads the user-provided rigid rider GLB via the manifest (low-poly pass). */
  private async loadCharacter(): Promise<void> {
    try {
      const assets = new AssetManager(characterManifest);
      await assets.loadAll();
      this.renderer?.setCharacterModel(assets.get('character-snowboarder') as ThreeGroup);
    } catch (error) {
      console.warn('GameApp: rider GLB failed to load; keeping primitive avatar', error);
    }
  }

  /** Loads the Blender-exported El Colorado bundle via the manifest. */
  private async loadElColorado(): Promise<{
    definition: MountainDefinition;
    terrain: MeshTerrain;
  }> {
    const assets = new AssetManager(elColoradoManifest);
    await assets.loadAll();

    const definition = buildMountainDefinition({
      mountainId: 'el-colorado',
      pistes: assets.get('mountain-el-colorado-pistes') as JsonAsset as unknown as PistesSourceFile,
      lifts: assets.get('mountain-el-colorado-lifts') as JsonAsset as unknown as LiftsSourceFile,
      gameplay: assets.get(
        'mountain-el-colorado-gameplay',
      ) as JsonAsset as unknown as GameplaySourceFile,
    });
    const terrain = extractMeshTerrain(
      assets.get('mountain-el-colorado-terrain') as ThreeGroup,
      definition,
    );
    this.meshTerrain = terrain;
    return { definition, terrain };
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafHandle);
    window.removeEventListener('keydown', this.onRestartKey);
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
    const inputSnapshot = this.input.sample();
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
    this.renderer.render(
      this.simulation.previousState,
      this.simulation.state,
      this.clock.alpha,
      frameDeltaSec,
      { debug: this.debugControls.gizmosEnabled ? this.gizmoData() : undefined },
    );
    this.perf.reportRender(performance.now() - renderStart);
    this.perf.endFrame(frameDeltaSec * 1000);

    // --- Motion feedback (data-driven, all toggleable) ---
    const player = this.simulation.state.player;
    const speedKmh = Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z) * 3.6;
    const impact = detectImpact(this.simulation.previousState.player, player);
    if (impact) {
      if (this.debugControls.feedback.shake) {
        this.renderer.addImpact(impact.verticalSpeedMs);
      }
      if (this.debugControls.feedback.landingImpulse) {
        this.renderer.addImpact(impact.verticalSpeedMs * 0.5);
      }
      this.wind.thump(this.debugControls.feedback.wind, impact.verticalSpeedMs);
    }
    this.wind.update(this.debugControls.feedback.wind, speedKmh);
    this.speedLines?.update(this.debugControls.feedback.speedLines, speedKmh);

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
    const runSec =
      run.status === 'RUNNING'
        ? run.elapsedTicks * FIXED_DT
        : run.status === 'FINISHED'
          ? (run.finishTick - run.startTick) * FIXED_DT
          : 0;
    const pisteLine = state.piste.insideKnownPiste
      ? `${state.piste.currentPisteId?.toUpperCase()} · ${state.piste.distanceFromCenterline.toFixed(0)} m`
      : state.piste.nearestPisteId
        ? `OFF-PISTE · near ${state.piste.nearestPisteId.toUpperCase()} · ${state.piste.distanceFromCenterline.toFixed(0)} m`
        : 'OFF-PISTE';
    const runLine =
      run.status === 'IDLE'
        ? '—'
        : `#${run.index} · ${formatRunTime(runSec)}${run.status === 'FINISHED' ? ' ✓' : ''}`;
    return {
      fps: this.perf.fps,
      tick: state.tick,
      elapsedSec: state.tick * FIXED_DT,
      fixedDtMs: FIXED_DT * 1000,
      accumulatorMs: this.clock.accumulatorSec * 1000,
      alpha: this.clock.alpha,
      position: p.position,
      velocity: p.velocity,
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
