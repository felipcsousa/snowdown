import { GamepadInput } from '../input/GamepadInput';
import { InputManager } from '../input/InputManager';
import { KeyboardInput } from '../input/KeyboardInput';
import { RapierPhysicsAdapter } from '../physics/RapierPhysicsAdapter';
import { Renderer } from '../render/Renderer';
import { PerformanceMonitor } from '../diagnostics/PerformanceMonitor';
import { DebugOverlay, type DebugRow } from '../diagnostics/DebugOverlay';
import { DebugControls } from '../diagnostics/DebugControls';
import { downloadTelemetryJson } from '../diagnostics/telemetryDownload';
import { Hud } from '../ui/Hud';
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
import { buildTrackSegments, createGrayboxTrack } from '../simulation/systems/GrayboxTrack';
import { classifyEdgeState } from '../simulation/tuning/SnowboardTuning';
import { ASSIST_BY_MODE, type ControlMode } from '../simulation/controls/ControlTypes';
import { AssetManager } from '../assets/AssetManager';
import { bootstrapManifest } from '../assets/AssetManifest';

/**
 * Wires all layers and runs the main loop:
 *
 *   frameDelta → SimulationClock.accumulate()
 *   while pending: Simulation.step(fixedDt) → telemetry
 *   alpha = accumulator / fixedDt → Renderer.render(prev, curr, alpha)
 *
 * The GameApp owns composition; it contains no gameplay rules itself.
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

  private physics: RapierPhysicsAdapter | null = null;
  private readonly clock = new SimulationClock({
    fixedDt: FIXED_DT,
    maxSubSteps: MAX_SUBSTEPS,
    maxFrameDelta: MAX_FRAME_DELTA,
  });

  private simulation: Simulation | null = null;
  private renderer: Renderer | null = null;
  private controlMode: ControlMode = 'simple';
  private input: InputManager | null = null;
  private lastInput: InputSnapshot | null = null;

  private rafHandle = 0;
  private lastFrameMs = 0;
  private disposed = false;

  private modeMenu: HTMLDivElement | null = null;
  private runStarted = false;
  private restartListener: (() => void) | null = null;
  private readonly onRestartKey = (e: KeyboardEvent): void => {
    if (e.code === 'KeyR' && this.runStarted) {
      // Troca de modo só entre corridas: R volta ao menu (recarga limpa).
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
    const menu = document.createElement('div');
    menu.className = 'mode-menu';
    menu.innerHTML = `
      <h1>SNOWDOWN</h1>
      <p>escolha o controle da corrida</p>
      <div class="mode-options">
        <button type="button" data-mode="simple">
          <strong>SIMPLE</strong>
          <span>A/D steer · Shift freio · C tuck · Espaço pop</span>
          <span>o assist coloca edge, peso e pressão</span>
        </button>
        <button type="button" data-mode="pro">
          <strong>PRO</strong>
          <span>A/D lean · W/S peso · Q/E heel·toe · Shift skid</span>
          <span>virar é colocar edge — sem atalhos</span>
        </button>
      </div>
      <p class="mode-hint">teclas 1 / 2 · R durante a corrida volta aqui</p>`;
    menu.querySelectorAll<HTMLButtonElement>('button[data-mode]').forEach((button) => {
      button.addEventListener('click', () => {
        void this.beginRun(button.dataset.mode as ControlMode);
      });
    });
    const onMenuKey = (e: KeyboardEvent): void => {
      if (e.code === 'Digit1') void this.beginRun('simple');
      if (e.code === 'Digit2') void this.beginRun('pro');
    };
    window.addEventListener('keydown', onMenuKey, { once: false });
    this.menuKeyHandler = onMenuKey;
    this.container.appendChild(menu);
    this.modeMenu = menu;
  }

  private menuKeyHandler: ((e: KeyboardEvent) => void) | null = null;

  async beginRun(mode: ControlMode): Promise<void> {
    const menuKeyHandler = this.menuKeyHandler;
    if (this.modeMenu) {
      if (menuKeyHandler) window.removeEventListener('keydown', menuKeyHandler);
      this.menuKeyHandler = null;
      this.modeMenu.remove();
      this.modeMenu = null;
    }
    if (this.runStarted) return;
    this.runStarted = true;
    await this.start(mode);
  }

  async start(mode: ControlMode = 'simple'): Promise<void> {
    this.physics = new RapierPhysicsAdapter(GRAVITY);
    this.renderer = new Renderer(this.container);

    const assets = new AssetManager(bootstrapManifest);
    await assets.loadAll();

    await this.physics.init();
    this.simulation = new Simulation({
      physics: this.physics,
      seed: DEFAULT_SEED,
      worldSetup: createGrayboxTrack,
      controlMode: mode,
      assist: ASSIST_BY_MODE[mode],
    });
    this.controlMode = mode;

    // Graybox visual: um box por segmento, alternando o tom para leitura.
    buildTrackSegments().forEach((segment, i) => {
      this.renderer!.addTrackSegment(
        segment.center,
        segment.rotation,
        segment.halfExtents,
        i % 2 === 1,
      );
    });

    this.input = new InputManager([new KeyboardInput(window), new GamepadInput(navigator)]);

    this.lastFrameMs = performance.now();
    this.rafHandle = requestAnimationFrame(this.frame);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafHandle);
    window.removeEventListener('keydown', this.onRestartKey);
    if (this.menuKeyHandler) {
      window.removeEventListener('keydown', this.menuKeyHandler);
      this.menuKeyHandler = null;
    }
    this.debugControls.dispose();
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
      {
        // Banking visual: segue o edge do modelo (menor no ar).
        leanRad:
          (this.simulation.state.player.board.edgeAngleDeg / 60) *
          0.4 *
          (this.simulation.state.player.grounded ? 1 : 0.4),
        debug: this.debugControls.gizmosEnabled ? this.gizmoData() : undefined,
      },
    );
    this.perf.reportRender(performance.now() - renderStart);
    this.perf.endFrame(frameDeltaSec * 1000);

    // --- UI ---
    this.hud.update(this.hudData());
    if (this.debugOverlay.isVisible) {
      this.debugOverlay.update(this.debugRows());
    }
  };

  private hudData() {
    const state = this.simulation!.state;
    const p = state.player;
    const edgeLabel = classifyEdgeState(
      p.grounded,
      Math.hypot(p.velocity.x, p.velocity.z),
      Math.abs(p.board.edgeAngleDeg),
      p.board.slipAngleDeg,
      p.board.skidRatio,
    );
    return {
      fps: this.perf.fps,
      tick: state.tick,
      elapsedSec: state.run.elapsedSec,
      fixedDtMs: FIXED_DT * 1000,
      accumulatorMs: this.clock.accumulatorSec * 1000,
      alpha: this.clock.alpha,
      position: p.position,
      velocity: p.velocity,
      grounded: p.grounded,
      edgeState: edgeLabel.label,
      edgeStateTone: edgeLabel.tone,
      mode: this.controlMode,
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
    const edgeLabel = classifyEdgeState(
      p.grounded,
      Math.hypot(p.velocity.x, p.velocity.z),
      Math.abs(p.board.edgeAngleDeg),
      p.board.slipAngleDeg,
      p.board.skidRatio,
    );

    return [
      { label: 'FPS', value: `${this.perf.fps}` },
      {
        label: 'FRAME TIME',
        value: `avg ${this.perf.frameMsAvg.toFixed(2)}ms / max ${this.perf.frameMsMax.toFixed(2)}ms`,
      },
      {
        label: 'TICK',
        value: `${state.tick} @ ${SIMULATION_HZ} Hz (${state.run.elapsedSec.toFixed(2)}s)`,
      },
      {
        label: 'STEPS/FRAME',
        value: `${this.perf.lastSimSteps} (${this.perf.lastSimMs.toFixed(2)}ms)`,
      },
      { label: 'EDGE STATE', value: edgeLabel.label, tone: edgeLabel.tone },
      {
        label: 'MODE',
        value: `${this.controlMode.toUpperCase()} · stab ${this.simulation!.assist.turnStabilization.toFixed(2)}`,
      },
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
