import { PreferenceStore } from '../ui/preferences';
import { PresentationMenu } from '../ui/PresentationMenu';
import { GamepadInput } from '../input/GamepadInput';
import { SKATE_PULSE_DECAY } from '../render/objects/riderAnimation';
import { InputManager } from '../input/InputManager';
import { KeyboardInput } from '../input/KeyboardInput';
import { TouchInput } from '../input/TouchInput';
import { TouchControls } from '../ui/TouchControls';
import { isTouchDevice } from '../render/quality';
import { RapierPhysicsAdapter } from '../physics/RapierPhysicsAdapter';
import { Renderer } from '../render/Renderer';
import { RideAudio } from '../audio/RideAudio';
import { iceField } from '../audio/rideAudioMix';
import { RideDirector } from '../audio/rideDirector';
import { nextTimeOfDay, timeOfDayPinned } from '../render/timeOfDay';
import { DayLight, type SkyCover } from '../render/DayLight';
import { weatherLook } from '../render/weatherLook';
import { rideTimeLapse, SkyDrift } from '../render/skyDrift';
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
import {
  regionById,
  type MountainDefinition,
  type RegionDefinition,
} from '../simulation/mountain/MountainDefinition';
import { difficultyCss } from '../render/difficultyPalette';
import { buildDebugRows, buildHudData, type HudViewContext } from '../ui/hudViewModel';
import { buildPinePeakBundle, type PinePeakBundle } from './pinepeakBundle';
import { GameController } from './gameController';
import { loadGameCharacters, loadPinePeakLibrary } from './gameAssets';
import { MountainSession } from '../simulation/session/MountainSession';
import { ASSIST_BY_MODE, type ControlMode } from '../simulation/controls/ControlTypes';
import { createSingleFlightLoader } from '../assets/singleFlight';

/** Boarding zones of ALL lifts (HUD prompt); empty when absent. */
function resolveBoardingZones(definition: MountainDefinition): RegionDefinition[] {
  return definition.lifts
    .map((lift) => regionById(definition, lift.boardingRegionId))
    .filter((region): region is RegionDefinition => region !== null);
}

/** What modal (if any) owns the screen — and therefore the pause. See
 *  GameApp.modal. */
type Modal = 'pause' | 'map' | 'lodge' | 'guide' | 'result';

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
  private dayLight: DayLight | null = null;
  /** The weather's own pace between chairs, and the sky last put in the light. */
  private readonly skyDrift = new SkyDrift();
  private skyApplied = Number.NaN;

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
  private readonly preferences = new PreferenceStore();
  private presentationMenu: PresentationMenu | null = null;
  private touchControls: TouchControls | null = null;
  private touch: TouchInput | null = null;
  private paused = false;
  private menuPadHeld = false;
  private inputBlockedUntilRelease = false;
  /** First finger on a touchscreen laptop: mount the on-screen controls. */
  private readonly onFirstTouch = (): void => {
    if (this.touch) this.mountTouch(this.touch);
  };
  private readonly onPresentationKey = (e: KeyboardEvent): void => {
    document.body.dataset.inputDevice = 'keyboard';
    if (!this.simulation || e.repeat) return;
    this.audio.ensureStarted();
    if (e.code === 'Escape' && (this.modal === null || this.modal === 'result')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      this.openPause();
    } else if (this.modal !== null && this.modal !== 'result') {
      // Menu-owned shortcuts must not reach gameplay or developer controls.
      if (
        e.code !== 'Escape' &&
        e.code !== 'KeyM' &&
        e.code !== 'Tab' &&
        !e.code.startsWith('Arrow') &&
        e.code !== 'Enter' &&
        e.code !== 'Space'
      )
        e.stopImmediatePropagation();
    }
  };
  /** The one modal allowed on screen — GameApp's pause truth. 'map' stands
   *  for any game-layer modal (trail map, lodge, heliski guide): the
   *  controller reports all three over a single boolean channel
   *  (onMapChange) that does not name them, and they pause identically. A
   *  'result' never blocks: it inherits the pause it opens over. */
  private modal: Modal | null = null;

  /** Esc / gamepad Start / a hidden tab: pause wins over every modal. The
   *  pause is applied once, here; the overlays that close underneath report
   *  back and are absorbed (no unpause round-trip, no spurious cue). */
  private openPause(): void {
    if (this.modal === 'pause') return;
    this.openModal('pause');
    this.resultOverlay?.hide();
    this.game?.closeOverlays();
    this.presentationMenu?.show();
  }

  /** The ONE writer of the paused truth — only modal transitions reach it:
   *  clock/input reset, the audio gate and the body flag move together. */
  private setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.clock.reset();
    this.input?.reset();
    this.audio.setPaused(paused);
    this.inputBlockedUntilRelease = true;
    document.body.classList.toggle('game-paused', paused);
  }

  /** Opens (or moves within) the modal owner's state. Every pause-holding
   *  kind turns the pause on exactly once; a result never blocks — it
   *  inherits whatever pause it opens over (detailed-from-pause stays
   *  frozen, the auto-shown one keeps the mountain riding). */
  private openModal(kind: Modal): void {
    this.modal = kind;
    if (kind !== 'result') this.setPaused(true);
  }

  private closeModal(): void {
    if (this.modal === null) return;
    this.modal = null;
    this.setPaused(false);
  }

  /** The controller's modal channel (trail map, lodge and heliski guide all
   *  ride onMapChange). The overlays report; here — and only here — the
   *  pause is decided. Closes driven by this owner (openPause, resume)
   *  arrive while modal is 'pause'/null and are absorbed. */
  private onGameOverlayChange(open: boolean): void {
    if (open) {
      this.openModal('map');
      this.audio.cue('confirm');
    } else if (this.modal === 'map' || this.modal === 'lodge' || this.modal === 'guide') {
      this.closeModal();
      this.audio.cue('back');
    }
  }

  /** The result card vanished by itself (auto-hide). Owner-driven hides
   *  (openPause, resume) arrive under another modal and are absorbed. */
  private onResultClosed(): void {
    if (this.modal === 'result') this.closeModal();
  }

  private resume(): void {
    if (this.modal === null) return;
    this.closeModal();
    this.presentationMenu?.hide();
    this.resultOverlay?.hide();
    this.game?.closeOverlays();
    this.audio.ensureStarted();
    this.audio.cue('back');
  }

  /** The day's sky as the light sees it: the cover where the sky stands at
   *  `lightFraction` (the day's own cover, drifting between chairs). */
  private daySkyCover(): (lightFraction: number) => SkyCover {
    const game = this.game;
    if (!game) return () => ({ overcast: 0, haze: 0 });
    return (lightFraction) => weatherLook(game.weatherAt(this.skyAt(lightFraction)));
  }

  /** A new day's sky: its cover over the hours goes into the light. */
  private applyWeather(): void {
    if (!this.game) return;
    this.dayLight?.setOvercast(this.daySkyCover());
  }

  /** Where the sky is while the light shows `lightFraction` (see SkyDrift). */
  private skyAt(lightFraction: number): number {
    const game = this.game;
    if (!game) return lightFraction;
    return this.skyDrift.at(lightFraction, game.dayFraction, game.dayFractionAfterChair);
  }

  /** Where the sky is right now: where the light stands (which a lift ride
   *  carries ahead), under the drift the mountain has covered on its own. */
  private skyNow(): number {
    return this.skyAt(this.dayLight?.shownFraction ?? this.game?.dayFraction ?? 0);
  }

  /**
   * The weather of this frame. On a lift it crosses the hour with the
   * light, the clouds streaming overhead; out on the mountain it drifts on
   * by itself, toward what the next chair brings. The sky's cover, the air
   * and the ground all read the same point of the day, so a squall arrives
   * with its sky.
   */
  private updateWeather(frameDeltaSec: number, rideProgress: number | null): void {
    if (!this.game || !this.renderer) return;
    const riding = rideProgress !== null;
    this.skyDrift.advance(frameDeltaSec, this.game.dayFraction, !riding);
    const sky = this.skyNow();
    // The light stands still between chairs: when the sky moved under it,
    // the same hour is applied again (a couple of times a second is plenty).
    if (Math.abs(sky - this.skyApplied) > SKY_REFRESH_STEP || Number.isNaN(this.skyApplied)) {
      this.skyApplied = sky;
      if (!riding) this.dayLight?.refresh();
    }
    this.renderer.setWeather(weatherLook(this.game.weatherAt(sky)));
    this.renderer.setSkyLapse(
      riding && !this.preferences.value.reducedMotion ? rideTimeLapse(rideProgress) : 0,
    );
  }

  private retryTarget(): ReturnType<GameController['retryTarget']> {
    return this.simulation ? (this.game?.retryTarget(this.simulation.state) ?? null) : null;
  }
  /** Back to the start of the piste being raced (or the last one finished). */
  private retryPiste(): void {
    const target = this.retryTarget();
    if (!target || !this.simulation?.warpTo(target.spawn)) return;
    this.resultOverlay?.hide();
    if (this.paused) this.resume();
    this.audio.cue('start');
  }

  /**
   * The per-frame soundscape decision (see src/audio/rideDirector.ts): world
   * facts + event edges + the continuous mix. Null until the mountain
   * definition is in (start); every use is guarded.
   */
  private rideDirector: RideDirector | null = null;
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
  /** Terrain + scenery bake in a worker, started while the menu shows. */
  private readonly pinepeakBakeOnce = createSingleFlightLoader(() => bakePinePeak());
  private readonly pinepeakLibraryOnce = createSingleFlightLoader(loadPinePeakLibrary);
  private readonly onRestartKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyT' && this.renderer) {
      // Time of day: day → golden hour → morning (presentation only). With a
      // live DayLight the pin holds the look (the schedule resumes from the
      // real hour at the next retarget); the fallback talks to the renderer.
      const next = nextTimeOfDay(this.renderer.timeOfDay.id);
      if (this.dayLight) this.dayLight.pin(next);
      else this.renderer.setTimeOfDay(next);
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
    if (document.hidden) {
      this.clock.reset();
      this.audio.suspend();
      if (this.simulation) this.openPause();
    }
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
    window.addEventListener('keydown', this.onPresentationKey, true);
    this.audio.setPreferences(this.preferences.value);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
  }

  /** Pre-run mode selection. The lock is structural: the run's Simulation is
   *  built with the chosen mode and nothing can change it mid-run. */
  showModeMenu(): void {
    void this.pinepeakBakeOnce().catch((error: unknown) => {
      console.warn('GameApp: pinepeak bake warm-up falhou (tenta de novo no Play)', error);
    });
    void this.pinepeakLibraryOnce().catch((error: unknown) => {
      console.warn('GameApp: pinepeak library warm-up falhou (tenta de novo no Play)', error);
    });
    this.modeMenu = new ModeMenu(
      this.container,
      (mode) => void this.beginRun(mode),
      this.preferences,
      (name) => {
        this.audio.ensureStarted();
        this.audio.setPreferences(this.preferences.value);
        this.audio.cue(name);
      },
    );
  }

  async beginRun(mode: ControlMode): Promise<void> {
    if (this.runStarted) return;
    this.runStarted = true;
    this.audio.ensureStarted();
    this.audio.setPreferences(this.preferences.value);
    try {
      await this.start(mode);
      // The title screen covers the world bake; it fades once we can ride.
      this.modeMenu?.dispose();
      this.modeMenu = null;
    } catch (error) {
      console.error('PinePeak: falha ao preparar a montanha', error);
      this.runStarted = false;
      cancelAnimationFrame(this.rafHandle);
      this.teardownWorld();
      this.modeMenu?.showError();
      if (!this.modeMenu) throw error;
    }
  }

  private async start(mode: ControlMode): Promise<void> {
    stage('enter');
    // One mountain, one world space, one terrain. Built once; every system
    // consumes it as data.
    this.physics = new RapierPhysicsAdapter(GRAVITY);
    this.renderer = new Renderer(this.container);
    // One read, two consumers (renderer pose + FS/BS naming in the session).
    const stance = loadStance();
    this.renderer.setStance(stance);
    this.resultOverlay = new ResultOverlay(
      this.container,
      () => {
        if (this.paused) this.resume();
        else {
          this.closeModal();
          this.audio.cue('back');
        }
      },
      () => this.retryPiste(),
      (open) => (open ? this.openModal('result') : this.onResultClosed()),
    );
    this.presentationMenu = new PresentationMenu(this.container, this.preferences, {
      resume: () => this.resume(),
      map: () => {
        this.presentationMenu?.hide();
        this.game?.toggleMap();
      },
      result: () => {
        if (!this.resultOverlay?.hasLast) return; // keep the menu up: nothing to show
        // The detailed result inherits the pause: opening it over the menu
        // keeps the mountain frozen until it is dismissed.
        this.openModal('result');
        this.presentationMenu?.hide();
        this.resultOverlay.showLast();
      },
      hasResult: () => this.resultOverlay?.hasLast ?? false,
      retryName: () => this.retryTarget()?.name ?? null,
      retry: () => this.retryPiste(),
      notebook: () => this.game?.notebookView() ?? null,
      equipJacket: (id) => this.game?.equipJacket(id),
      lessonName: () => this.game?.lessonName ?? null,
      endLesson: () => {
        this.game?.endLesson();
        this.resume();
      },
      title: () => {
        location.hash = '';
        location.reload();
      },
      changed: () => {
        this.audio.setPreferences(this.preferences.value);
        this.audio.cue('confirm');
      },
      cue: (name) => this.audio.cue(name),
    });

    // Character GLB loads in parallel with the mountain bundle; the priority
    // chain keeps the primitive fallback rider on total failure (avatar
    // contract is unaffected).
    const characterLoad = loadGameCharacters(this.renderer);

    const bundle: PinePeakBundle = buildPinePeakBundle({
      library: this.pinepeakLibraryOnce(),
      baked: await this.pinepeakBakeOnce(),
    });
    this.modeMenu?.setStage('Preparando os equipamentos…');
    const definition = bundle.definition;

    this.boardingZones = resolveBoardingZones(definition);
    this.rideDirector = new RideDirector({
      audio: this.audio,
      world: {
        // Base areas the crowd murmur comes from (lift boarding, run finishes).
        crowdSpots: definition.regions
          .filter((r) => r.kind !== 'run-start')
          .map((r) => ({ x: r.position.x, z: r.position.z, radius: r.radius })),
        liftPaths: new Map(definition.lifts.map((lift) => [lift.id, lift.path])),
        iceField,
      },
    });
    this.game = new GameController({
      container: this.container,
      renderer: this.renderer,
      stance,
      definition,
      content: bundle.game,
      // The overlays report; the modal owner above decides the pause.
      onMapChange: (open) => this.onGameOverlayChange(open),
      // The view models ask where the sky is; only the app can answer (it
      // owns the drift between chairs and where the light stands).
      skyNow: () => this.skyNow(),
      onFeedback: (tone) => this.audio.cue(tone === 'info' ? 'start' : tone),
      // Waking up at the lodge is a cut: the morning light is simply there.
      onDayChange: () => {
        this.applyWeather();
        this.dayLight?.cutTo(this.game?.dayFraction ?? 0);
      },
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

    this.modeMenu?.setStage('Preparando a neve e as pistas…');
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

    // The day's light follows the vacation clock — unless the URL pins one.
    // The day's cover travels with the constructor's first bake: building
    // the light clear and re-baking it a line later would spend a render.
    this.dayLight = timeOfDayPinned(window.location.hash)
      ? null
      : new DayLight(this.renderer, this.game.dayFraction, this.daySkyCover());
    this.game.announceDay();

    this.renderer.setCollisionProbe((origin, dir, maxDist) => {
      const hit = this.physics?.raycast(origin, dir, maxDist, this.simulation?.playerBody);
      return hit ? hit.distance : null;
    });
    this.renderer.setGroundClearanceProbe((origin, dir, maxDist) => {
      const hit = this.physics?.raycast(
        origin,
        dir,
        maxDist,
        this.simulation?.playerBody,
        'ground',
      );
      return hit ? hit.distance : null;
    });
    stage('renderer-world');
    // Progressive: the ride starts on the primitive rider; the rigged GLB
    // swaps in whenever it lands (the crowd follows it).
    void characterLoad.catch((error: unknown) => {
      console.warn('GameApp: personagem não carregou; avatar primitivo mantido', error);
    });
    // Compile every material in parallel before the first frame (no hitch).
    this.modeMenu?.setStage('Ajustando a luz da montanha…');
    await this.renderer.precompile();
    stage('character');
    this.speedLines = new SpeedLines(this.container);
    this.audio.ensureStarted();
    stage('audio');
    const touch = new TouchInput();
    this.touch = touch;
    this.input = new InputManager([new KeyboardInput(window), new GamepadInput(navigator), touch]);
    // Phones get the on-screen controls up front; a touchscreen laptop gets
    // them on the first finger. The listener is a field so dispose() (and a
    // failed beginRun) can drop it — a stale one would mount controls around
    // an input source nothing samples anymore.
    if (isTouchDevice()) this.mountTouch(touch);
    else window.addEventListener('touchstart', this.onFirstTouch, { once: true, passive: true });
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

  private mountTouch(touch: TouchInput): void {
    if (this.touchControls || this.disposed) return;
    document.body.dataset.inputDevice = 'touch';
    this.touchControls = new TouchControls(
      this.container,
      this.game?.promptElement ?? null,
      touch,
      {
        pause: () => (this.paused ? this.resume() : this.openPause()),
        map: () => this.game?.toggleMap(),
      },
    );
  }

  /**
   * The world every nullable piece lives in, dropped in reverse construction
   * order. Shared by dispose() and by a failed beginRun (which keeps the
   * mode menu alive to show the error); session-independent teardown stays
   * at each call site.
   */
  private teardownWorld(): void {
    window.removeEventListener('touchstart', this.onFirstTouch);
    this.presentationMenu?.dispose();
    this.presentationMenu = null;
    this.touchControls?.dispose();
    this.touchControls = null;
    this.touch = null;
    this.resultOverlay?.dispose();
    this.resultOverlay = null;
    this.game?.dispose();
    this.game = null;
    this.input?.dispose();
    this.input = null;
    this.minimap?.dispose();
    this.minimap = null;
    this.speedLines?.dispose();
    this.speedLines = null;
    this.renderer?.dispose();
    this.renderer = null;
    // The director holds only world facts + the shared audio — rebuilt by the
    // next start(); dropping it keeps a failed beginRun from leaving one behind.
    this.rideDirector = null;
    this.physics?.dispose();
    this.physics = null;
    this.simulation = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafHandle);
    window.removeEventListener('keydown', this.onRestartKey);
    window.removeEventListener('keydown', this.onPresentationKey, true);
    if (document.body.dataset.inputDevice === 'touch') {
      delete document.body.dataset.inputDevice;
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.modeMenu?.dispose();
    this.teardownWorld();
    this.debugControls.dispose();
    this.audio.dispose();
    this.hud.dispose();
    this.debugOverlay.dispose();
  }

  private readonly frame = (nowMs: number): void => {
    if (this.disposed || !this.simulation || !this.renderer || !this.input) return;
    this.rafHandle = requestAnimationFrame(this.frame);

    const frameDeltaSec = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    this.perf.beginFrame(nowMs);

    const pad = [...navigator.getGamepads()].find((p) => p?.connected);
    const menuPressed = pad?.buttons[9]?.pressed ?? false;
    if (menuPressed && !this.menuPadHeld) {
      if (this.paused) this.resume();
      else this.openPause();
    }
    if (pad && (pad.buttons.some((b) => b.pressed) || pad.axes.some((a) => Math.abs(a) > 0.3)))
      document.body.dataset.inputDevice = 'gamepad';
    this.menuPadHeld = menuPressed;
    if (this.paused || document.hidden) {
      this.clock.reset();
      this.input.reset();
      this.touchControls?.reset();
      this.perf.endFrame(frameDeltaSec * 1000);
      return;
    }
    // Require release of gameplay buttons after dismissing a menu.
    if (this.inputBlockedUntilRelease) {
      const held =
        pad?.buttons.some((b, i) => i !== 9 && b.pressed) ||
        pad?.axes.some((a) => Math.abs(a) > 0.3);
      if (held) {
        this.input.reset();
        this.touchControls?.reset();
        this.clock.reset();
        this.perf.endFrame(frameDeltaSec * 1000);
        return;
      }
      this.inputBlockedUntilRelease = false;
    }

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
        const result = this.game?.onRunFinished(run);
        this.resultOverlay?.show(run, result);
        this.audio.cue(result?.newRecord ? 'record' : result?.medal ? 'medal' : 'confirm');
      }
      runSystem.completed.length = 0;
      for (const ride of liftSystem.completedRides) {
        this.session.recordLift(ride.liftId);
        this.game?.onLiftRide();
      }
      liftSystem.completedRides.length = 0;
      for (const liftId of liftSystem.liftIds()) {
        this.renderer.updateLiftChairs(liftId, liftSystem.chairPoses(liftId));
      }
    }
    const liftRide =
      this.simulation.state.transport.status === 'ON_LIFT'
        ? this.simulation.state.transport.rideProgress
        : null;
    if (this.dayLight && this.game) {
      this.dayLight.update(
        frameDeltaSec,
        this.game.dayFraction,
        liftRide,
        this.game.dayFractionAfterChair,
      );
    }
    this.updateWeather(frameDeltaSec, liftRide);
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
      {
        debug: this.debugControls.gizmosEnabled ? this.gizmoData() : undefined,
        offPiste: this.simulation.state.piste.offPiste,
      },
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
    if (impact) {
      // ONE dispatch per effect: addImpact drives the shake, addLandingDip the
      // dip — the old double addImpact double-counted both channels.
      if (this.debugControls.feedback.shake && !this.preferences.value.reducedMotion) {
        this.renderer.addImpact(impact.verticalSpeedMs);
      }
      if (this.debugControls.feedback.landingImpulse && !this.preferences.value.reducedMotion) {
        this.renderer.addLandingDip(impact.verticalSpeedMs);
      }
      this.audio.landing((impact.verticalSpeedMs - 3) / 9, player.landingGrade === 'sketchy');
      rumble(Math.min(1, impact.verticalSpeedMs / 10), 120);
    }
    // The director owns the ride soundscape decision (event edges + the
    // continuous mix); the app keeps only the devices: the crowd's visual
    // reaction beside each cheer, and the gamepad rumble for a fall.
    const fallImpact = this.rideDirector?.frame(
      this.simulation.previousState.player,
      player,
      {
        status: this.simulation.state.transport.status,
        prevStatus: this.simulation.previousState.transport.status,
        liftId: this.simulation.state.transport.liftId,
      },
      frameDeltaSec,
      {
        input,
        offPiste: this.simulation.state.piste.offPiste,
        foliage: this.renderer.drainFoliageTouches(),
        trickLandings: this.simulation.trickLandings,
        onCrowdCheer: (size) => this.renderer?.cheerCrowd(size),
      },
    );
    if (fallImpact != null) rumble(fallImpact, FALL_RUMBLE_MS);
    this.speedLines?.update(
      this.debugControls.feedback.speedLines && !this.preferences.value.reducedMotion,
      speedKmh,
      frameDeltaSec,
    );

    // --- Game layer (session/HUD/trail map) + technical UI ---
    this.game?.update(this.simulation, frameDeltaSec);
    // The rider's speed decides the stick's auto-skate (a model concern: the
    // view must not be the writer).
    this.touch?.setSpeed(speedKmh / 3.6);
    const hudCtx = this.hudViewContext();
    this.hud.update(buildHudData(hudCtx));
    this.touchControls?.update();
    if (this.debugOverlay.isVisible) {
      this.debugOverlay.update(buildDebugRows(hudCtx));
    }
    this.motionAudit?.frame(
      nowMs,
      this.simulation,
      this.clock,
      this.renderer,
      steps,
      frameDeltaSec,
    );
  };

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
      sceneryStats: renderer.sceneryStats,
      renderInfo: {
        calls: renderer.renderInfo.render.calls,
        triangles: renderer.renderInfo.render.triangles,
        geometries: renderer.renderInfo.memory.geometries,
        textures: renderer.renderInfo.memory.textures,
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

/** A fall rumbles at full strength (the director reports the impact); the
 *  device-side half — how long — lives with the device call. */
const FALL_RUMBLE_MS = 260;
/** Day fraction the drifting sky moves before the light is applied again
 *  (≈ twice a second at SkyDrift's pace). */
const SKY_REFRESH_STEP = 0.0003;

/** Gamepad haptics (Chromium `vibrationActuator`); silently absent elsewhere. */
function rumble(strength01: number, durationMs: number): void {
  const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
  for (const pad of pads) {
    const actuator = (
      pad as
        | (Gamepad & {
            vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> };
          })
        | null
    )?.vibrationActuator;
    void actuator
      ?.playEffect?.('dual-rumble', {
        duration: durationMs,
        strongMagnitude: strength01 * 0.8,
        weakMagnitude: strength01,
      })
      .catch(() => undefined);
  }
}

/** Load stage: `STG:<label>` title (e2e probes) + a performance mark
 *  (`stg:<label>`) so the startup timeline is measurable in DevTools. */
function stage(label: string): void {
  document.title = `STG:${label}`;
  performance.mark(`stg:${label}`);
}
