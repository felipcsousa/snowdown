import { GamepadInput } from '../input/GamepadInput';
import { SKATE_PULSE_DECAY } from '../render/objects/riderAnimation';
import { InputManager } from '../input/InputManager';
import { KeyboardInput } from '../input/KeyboardInput';
import { RapierPhysicsAdapter } from '../physics/RapierPhysicsAdapter';
import { Renderer } from '../render/Renderer';
import { RideAudio } from '../audio/RideAudio';
import type { Vec3 } from '../simulation/state/Vec3';
import {
  EdgeChangeDetector,
  crowdProximity,
  detectPop,
  iceField,
  nearestTowerDistance,
  surfaceMix,
  type CrowdSpot,
} from '../audio/rideAudioMix';
import { nextTimeOfDay } from '../render/timeOfDay';
import { loadStance } from '../render/stance';
import { bakePinePeak } from './pinepeakBake';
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
import { difficultyCss } from '../render/difficultyPalette';
import {
  buildDebugRows,
  buildHudData,
  type HudViewContext,
} from '../ui/hudViewModel';
import { buildGrayboxBundle } from './grayboxBundle';
import { buildDreamBundle, loadDreamMountainSource } from './dreamBundle';
import { buildPinePeakBundle } from './pinepeakBundle';
import { GameController } from './gameController';
import type { MountainBundle } from './mountainBundle';
import { MountainSession } from '../simulation/session/MountainSession';
import { ASSIST_BY_MODE, type ControlMode } from '../simulation/controls/ControlTypes';
import { AssetManager } from '../assets/AssetManager';
import {
  dreamLibraryManifest,
  pinepeakLibraryManifest,
  parkLibraryManifest,
  snowboardManifest,
} from '../assets/AssetManifest';
import { extractPinePeakLibrary, type PinePeakLibrary } from '../render/mountain/pinepeak/pinepeakLibrary';
import { extractParkLibrary, type ParkLibrary } from '../render/mountain/pinepeak/parkLibrary';
import {
  characterAssetManager,
  loadCharacterByPriority,
} from '../assets/characterFallback';
import { createSingleFlightLoader } from '../assets/singleFlight';

/** The playable mountains (P13): PinePeak by default; #dream / #graybox keep
 *  the other worlds. Uniform async factories — the app never branches on
 *  flavor beyond this one selection point. */
type MountainId = 'pinepeak' | 'dream' | 'graybox';
type BundleFactory = () => Promise<MountainBundle>;

function selectedMountainId(): MountainId {
  const hash = window.location.hash;
  if (hash.includes('graybox')) return 'graybox';
  if (hash.includes('dream')) return 'dream';
  return 'pinepeak';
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
 * gameplay rules itself (scoring/HUD/trail map live in GameController).
 */
export class GameApp {
  private readonly hud: Hud;
  private game: GameController | null = null;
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
  private readonly audio = new RideAudio();
  private readonly edgeChanges = new EdgeChangeDetector();
  /** Base areas the crowd murmur comes from (lift boarding, run finishes). */
  private crowdSpots: CrowdSpot[] = [];
  private liftPaths = new Map<string, Vec3[]>();
  private firstFrameMarked = false;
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
  /** Terrain + scenery bake in a worker, started while the menu shows. */
  private readonly pinepeakBakeOnce = createSingleFlightLoader(() => bakePinePeak());
  private readonly pinepeakLibraryOnce = createSingleFlightLoader(
    async (): Promise<PinePeakLibrary> => {
      const assets = new AssetManager(pinepeakLibraryManifest);
      await assets.loadAll();
      // The mountain-language GLB is optional (older checkouts ship none).
      let park: ParkLibrary | null = null;
      try {
        const parkAssets = new AssetManager(parkLibraryManifest);
        await parkAssets.loadAll();
        park = extractParkLibrary(parkAssets.get('park-library') as ThreeGroup);
      } catch (error) {
        console.warn('GameApp: park library indisponível; sinalização procedural mantida', error);
      }
      return extractPinePeakLibrary(assets.get('pinepeak-library') as ThreeGroup, park);
    },
  );
  private readonly onRestartKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyT' && this.renderer) {
      // Time of day: day → golden hour → morning (presentation only).
      this.renderer.setTimeOfDay(nextTimeOfDay(this.renderer.timeOfDay.id));
      return;
    }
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
    // Warm up the dream map while the user reads the menu (P11) — its GLBs
    // are the only async loads. The same single-flight operations serve the
    // later game start (P12.1 D).
    if (selectedMountainId() === 'dream') {
      void this.dreamTerrainOnce().catch((error: unknown) => {
        console.warn('GameApp: dream terrain warm-up falhou (tenta de novo no Play)', error);
      });
      void this.dreamLibraryOnce().catch((error: unknown) => {
        console.warn('GameApp: dream library warm-up falhou (tenta de novo no Play)', error);
      });
    }
    if (selectedMountainId() === 'pinepeak') {
      void this.pinepeakBakeOnce().catch((error: unknown) => {
        console.warn('GameApp: pinepeak bake warm-up falhou (tenta de novo no Play)', error);
      });
      void this.pinepeakLibraryOnce().catch((error: unknown) => {
        console.warn('GameApp: pinepeak library warm-up falhou (tenta de novo no Play)', error);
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

  /** The ONE map-selection branch (see selectedMountainId). */
  private bundleFactory(): BundleFactory {
    switch (selectedMountainId()) {
      case 'graybox':
        return async () => buildGrayboxBundle();
      case 'dream':
        return () =>
          buildDreamBundle({
            terrain: this.dreamTerrainOnce(),
            library: this.dreamLibraryOnce(),
            onStage: (label) => {
              document.title = label;
            },
          });
      case 'pinepeak':
        return async () =>
          buildPinePeakBundle({
            library: this.pinepeakLibraryOnce(),
            baked: await this.pinepeakBakeOnce(),
          });
    }
  }

  private async start(mode: ControlMode): Promise<void> {
    stage('enter');
    // ONE mountain, ONE world space, ONE terrain (P7 §1). Built once; every
    // system consumes it as data. The DREAM showcase carries El Colorado's
    // real piste traces; `#graybox` keeps the old fixture for regression.
    this.physics = new RapierPhysicsAdapter(GRAVITY);
    this.renderer = new Renderer(this.container);
    this.renderer.setStance(loadStance());
    this.resultOverlay = new ResultOverlay(this.container);

    // Character GLB loads in parallel with the mountain bundle; the priority
    // chain keeps the primitive fallback rider on total failure (avatar
    // contract is unaffected).
    const characterLoad = this.loadCharacter();

    // ONE mountain behind ONE interface (P12.1 C1): the flavor builders own
    // terrain extraction, dressing, obstacle colliders, look and fog — the
    // app layer never assembles a mountain by hand.
    const bundle = await this.bundleFactory()();
    const definition = bundle.definition;

    this.boardingZones = resolveBoardingZones(definition);
    this.crowdSpots = definition.regions
      .filter((r) => r.kind !== 'run-start')
      .map((r) => ({ x: r.position.x, z: r.position.z, radius: r.radius }));
    this.liftPaths = new Map(definition.lifts.map((lift) => [lift.id, lift.path]));
    this.game = new GameController({
      container: this.container,
      renderer: this.renderer,
      stance: loadStance(),
      definition,
      content: bundle.game,
    });
    this.minimapPistes = definition.pistes.map((piste) => ({
      id: piste.id,
      points: piste.centerline.map((pt) => ({ x: pt.x, z: pt.z })),
      color: difficultyCss(piste.difficulty),
    }));
    this.minimapLifts = definition.lifts.map((lift) => ({
      id: lift.id,
      points: lift.path.map((pt) => ({ x: pt.x, z: pt.z })),
    }));
    stage('world-setup');

    await this.physics.init();
    stage('physics-init');
    this.simulation = new Simulation({
      physics: this.physics,
      seed: DEFAULT_SEED,
      worldSetup: bundle.worldSetup,
      mountain: definition,
      controlMode: mode,
      assist: ASSIST_BY_MODE[mode],
    });
    this.controlMode = mode;
    stage('sim-built');

    const liftSystem = this.simulation.mountainSystems!.liftSystem;
    stage('renderer-attach');
    bundle.attach(this.renderer, (liftId) => liftSystem.chairCount(liftId));

    this.renderer.setCollisionProbe((origin, dir, maxDist) => {
      const hit = this.physics?.raycast(origin, dir, maxDist, this.simulation?.playerBody);
      return hit ? hit.distance : null;
    });
    stage('renderer-world');
    // Progressive: the ride starts on the primitive rider; the rigged GLB
    // swaps in whenever it lands (the crowd follows it).
    void characterLoad.catch((error: unknown) => {
      console.warn('GameApp: personagem não carregou; avatar primitivo mantido', error);
    });
    // Compile every material in parallel before the first frame (no hitch).
    await this.renderer.precompile();
    stage('character');
    this.speedLines = new SpeedLines(this.container);
    this.audio.ensureStarted();
    stage('audio');
    this.input = new InputManager([new KeyboardInput(window), new GamepadInput(navigator)]);
    this.minimap = new Minimap(this.container);
    this.minimap.setLandmarks(bundle.game?.landmarks ?? []);
    stage('input');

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
    // The Blender board swaps in after the rider (procedural board until then).
    try {
      const assets = new AssetManager(snowboardManifest);
      await assets.loadAll();
      const root = assets.get('snowboard') as ThreeGroup;
      const board = root.getObjectByName('BOARD');
      const binding = root.getObjectByName('BINDING');
      if (board && binding) renderer.setBoardModel(board, binding);
    } catch (error) {
      console.warn('GameApp: prancha Blender não carregou; prancha procedural mantida', error);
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
    this.audio.dispose();
    this.speedLines?.dispose();
    this.input?.dispose();
    this.renderer?.dispose();
    this.hud.dispose();
    this.game?.dispose();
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
    // On foot WASD is camera-relative: stamp the lens heading on the sample.
    inputSnapshot.viewYaw = this.renderer.cameraYaw();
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
        this.resultOverlay?.show(run, this.game?.onRunFinished(run));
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
    this.skatePulse = Math.max(0, this.skatePulse - frameDeltaSec * SKATE_PULSE_DECAY);
    if (input.skatePressed) this.skatePulse = 1;
    this.renderer.render(
      this.simulation.previousState,
      this.simulation.state,
      this.clock.alpha,
      frameDeltaSec,
      { debug: this.debugControls.gizmosEnabled ? this.gizmoData() : undefined },
      {
        brake: input.brake,
        skate: this.skatePulse,
        tuck: input.tuck,
        steer: input.moveRight,
        // moveForward is −1 nose … +1 tail; the body wants + = forward.
        fore: -input.moveForward,
      },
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
    if (!this.firstFrameMarked) {
      this.firstFrameMarked = true;
      performance.mark('stg:first-frame');
    }
    this.perf.endFrame(frameDeltaSec * 1000);

    // --- Motion feedback (data-driven, all toggleable) ---
    const player = this.simulation.state.player;
    const speedKmh = Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z) * 3.6;
    const impact = detectImpact(this.simulation.previousState.player, player);
    // F-key "wind" toggle is the audio switch (all layers).
    const audioOn = this.debugControls.feedback.wind;
    if (impact) {
      // ONE dispatch per effect: addImpact drives the shake, addLandingDip the
      // dip — the old double addImpact double-counted both channels.
      if (this.debugControls.feedback.shake) {
        this.renderer.addImpact(impact.verticalSpeedMs);
      }
      if (this.debugControls.feedback.landingImpulse) {
        this.renderer.addLandingDip(impact.verticalSpeedMs);
      }
      this.audio.landing(audioOn, (impact.verticalSpeedMs - 3) / 9, player.landingGrade === 'sketchy');
      rumble(Math.min(1, impact.verticalSpeedMs / 10), 120);
    }
    this.updateAudio(audioOn, frameDeltaSec);
    this.speedLines?.update(this.debugControls.feedback.speedLines, speedKmh, frameDeltaSec);

    // --- Game layer (session/HUD/trail map) + technical UI ---
    this.game?.update(this.simulation, frameDeltaSec);
    const hudCtx = this.hudViewContext();
    this.hud.update(buildHudData(hudCtx));
    if (this.debugOverlay.isVisible) {
      this.debugOverlay.update(buildDebugRows(hudCtx));
    }
    this.motionAudit?.frame(nowMs, this.simulation, this.clock, this.renderer, steps, frameDeltaSec);
  };

  /**
   * Ride soundscape for the frame: the continuous mix from the simulation
   * (edge, skid, surface, speed, posture, place) plus the discrete moments —
   * fall, pop, edge change, skate push, lift pick-up/drop-off, a crowd cheer
   * for a clean trick landed near people.
   */
  private updateAudio(on: boolean, frameDeltaSec: number): void {
    const sim = this.simulation;
    if (!sim) return;
    const state = sim.state;
    const prev = sim.previousState;
    const player = state.player;
    if (player.condition === 'FALLEN' && prev.player.condition !== 'FALLEN') {
      this.audio.fall(on);
      rumble(1, 260);
    }
    if (detectPop(prev.player, player)) this.audio.pop(on);
    const edgeChange = this.edgeChanges.update(player);
    if (edgeChange > 0) this.audio.edgeChange(on, edgeChange);
    if (sim.input.skatePressed) this.audio.crunch(on);
    if (player.jibSec > 0 && prev.player.jibSec === 0) this.audio.jibOn(on);
    const onLift = state.transport.status === 'ON_LIFT';
    if (onLift !== (prev.transport.status === 'ON_LIFT')) this.audio.liftClunk(on);

    const crowd = crowdProximity(player.position.x, player.position.z, this.crowdSpots);
    // Landings drained by the game layer after this: peek, don't consume.
    for (const landing of sim.trickLandings) {
      if (!landing.clean || landing.grade === 'sketchy') continue;
      const size = Math.min(
        1,
        0.25 + landing.spinDeg / 720 + Math.abs(landing.flipDeg) / 360 + landing.grabSec * 0.4 +
          landing.slideSec * 0.3 + (landing.perfect ? 0.2 : 0) + landing.amplitudeM * 0.05,
      );
      this.audio.cheer(on, size * crowd);
    }

    const hv = Math.hypot(player.velocity.x, player.velocity.z);
    const along =
      hv > 1e-3
        ? (player.velocity.x * player.boardForward.x + player.velocity.z * player.boardForward.z) / hv
        : 1;
    const liftPath = state.transport.liftId ? this.liftPaths.get(state.transport.liftId) : undefined;
    this.audio.update(
      on,
      {
        riding:
          state.transport.status === 'RIDING' && player.condition === 'RIDING' && !player.onFoot,
        grounded: player.grounded,
        onLift,
        onFoot: player.onFoot,
        speedMs: Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z),
        edgeAngleDeg: player.board.edgeAngleDeg,
        edgePressure: player.board.edgePressure,
        skidRatio: player.board.skidRatio,
        brake: sim.input.brake,
        tuck: sim.input.tuck,
        roughness: player.surfaceRoughness,
        travelSign: along < -0.2 ? -1 : 1,
        surface: surfaceMix(
          state.piste.offPiste,
          player.slopeAngleDeg,
          iceField(player.position.x, player.position.z),
        ),
        crowd,
        onJib: player.jibSec > 0,
        jibWobble: Math.abs(player.jibBalance),
      },
      frameDeltaSec,
      onLift && liftPath
        ? nearestTowerDistance(player.position.x, player.position.z, liftPath)
        : Infinity,
    );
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

/** Gamepad haptics (Chromium `vibrationActuator`); silently absent elsewhere. */
function rumble(strength01: number, durationMs: number): void {
  const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
  for (const pad of pads) {
    const actuator = (pad as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> } }) | null)
      ?.vibrationActuator;
    void actuator?.playEffect?.('dual-rumble', {
      duration: durationMs,
      strongMagnitude: strength01 * 0.8,
      weakMagnitude: strength01,
    }).catch(() => undefined);
  }
}

/** Load stage: `STG:<label>` title (e2e probes) + a performance mark
 *  (`stg:<label>`) so the startup timeline is measurable in DevTools. */
function stage(label: string): void {
  document.title = `STG:${label}`;
  performance.mark(`stg:${label}`);
}
