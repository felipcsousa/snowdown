import { GamepadInput } from '../input/GamepadInput';
import { InputManager } from '../input/InputManager';
import { KeyboardInput } from '../input/KeyboardInput';
import { RapierPhysicsAdapter } from '../physics/RapierPhysicsAdapter';
import { Renderer } from '../render/Renderer';
import { PerformanceMonitor } from '../diagnostics/PerformanceMonitor';
import { DebugOverlay } from '../diagnostics/DebugOverlay';
import { Hud } from '../ui/Hud';
import {
  FIXED_DT,
  GRAVITY,
  MAX_FRAME_DELTA,
  MAX_SUBSTEPS,
  SIMULATION_HZ,
} from '../simulation/config';
import { Simulation } from '../simulation/Simulation';
import { SimulationClock } from '../simulation/SimulationClock';
import { AssetManager } from '../assets/AssetManager';
import { bootstrapManifest } from '../assets/AssetManifest';

/**
 * Wires all layers and runs the main loop:
 *
 *   frameDelta → SimulationClock.accumulate()
 *   while pending: Simulation.step(fixedDt)
 *   alpha = accumulator / fixedDt → Renderer.render(prev, curr, alpha)
 *
 * The GameApp owns composition; it contains no gameplay rules itself.
 */
export class GameApp {
  private readonly hud: Hud;
  private readonly debugOverlay: DebugOverlay;
  private readonly perf = new PerformanceMonitor();

  private readonly physics = new RapierPhysicsAdapter(GRAVITY);
  private readonly clock = new SimulationClock({
    fixedDt: FIXED_DT,
    maxSubSteps: MAX_SUBSTEPS,
    maxFrameDelta: MAX_FRAME_DELTA,
  });

  private simulation: Simulation | null = null;
  private renderer: Renderer | null = null;
  private input: InputManager | null = null;

  private rafHandle = 0;
  private lastFrameMs = 0;
  private disposed = false;

  constructor(private readonly container: HTMLElement) {
    this.hud = new Hud(container);
    this.debugOverlay = new DebugOverlay(container);
  }

  async start(): Promise<void> {
    this.renderer = new Renderer(this.container);

    const assets = new AssetManager(bootstrapManifest);
    await assets.loadAll();

    await this.physics.init();
    this.simulation = new Simulation({ physics: this.physics, seed: 0x5e3d007 });

    this.input = new InputManager([new KeyboardInput(window), new GamepadInput(navigator)]);

    this.lastFrameMs = performance.now();
    this.rafHandle = requestAnimationFrame(this.frame);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.rafHandle);
    this.input?.dispose();
    this.renderer?.dispose();
    this.hud.dispose();
    this.debugOverlay.dispose();
    this.physics.dispose();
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
    this.simulation.applyInput(inputSnapshot);

    this.clock.accumulate(frameDeltaSec);
    let steps = 0;
    while (this.clock.hasPendingSteps()) {
      this.simulation.step();
      this.clock.consumeStep();
      steps += 1;
    }
    this.perf.reportSim(performance.now() - simStart, steps);

    // --- Render (interpolated) ---
    const renderStart = performance.now();
    this.renderer.render(
      this.simulation.previousState,
      this.simulation.state,
      this.clock.alpha,
      frameDeltaSec,
    );
    this.perf.reportRender(performance.now() - renderStart);
    this.perf.endFrame(frameDeltaSec * 1000);

    // --- UI ---
    this.hud.update(this.hudData());
    if (this.debugOverlay.isVisible) {
      this.debugOverlay.update(this.debugLines());
    }
  };

  private hudData() {
    const state = this.simulation!.state;
    return {
      fps: this.perf.fps,
      tick: state.tick,
      elapsedSec: state.run.elapsedSec,
      fixedDtMs: FIXED_DT * 1000,
      accumulatorMs: this.clock.accumulatorSec * 1000,
      alpha: this.clock.alpha,
      position: state.player.position,
      velocity: state.player.velocity,
      grounded: state.player.grounded,
    };
  }

  private debugLines(): string[] {
    const state = this.simulation!.state;
    const info = this.renderer!.renderInfo.render;
    return [
      `adapter: ${this.physics.name} | hz: ${SIMULATION_HZ}`,
      `frame: avg ${this.perf.frameMsAvg.toFixed(2)}ms / max ${this.perf.frameMsMax.toFixed(2)}ms | fps ${this.perf.fps}`,
      `sim: ${this.perf.lastSimSteps} steps, ${this.perf.lastSimMs.toFixed(2)}ms | render: ${this.perf.lastRenderMs.toFixed(2)}ms`,
      `clock: acc ${this.clock.accumulatorSec.toFixed(4)}s | α ${this.clock.alpha.toFixed(3)}`,
      `tick: ${state.tick} | pos ${state.player.position.x.toFixed(2)} ${state.player.position.y.toFixed(2)} ${state.player.position.z.toFixed(2)}`,
      `draw calls: ${info.calls} | triangles: ${info.triangles}`,
    ];
  }
}
