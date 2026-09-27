import * as THREE from 'three';
import type { Simulation } from '../simulation/Simulation';
import type { SimulationClock } from '../simulation/SimulationClock';
import type { RapierPhysicsAdapter } from '../physics/RapierPhysicsAdapter';
import type { Renderer } from '../render/Renderer';
import { FIXED_DT } from '../simulation/config';

/**
 * P12.5 motion audit instrumentation — measurement only, never gameplay.
 *
 * Activated by `#motionAudit` in the URL hash (GameApp gate); when absent the
 * module is never constructed and the production path is untouched. It
 * samples one record per rendered frame (sim position/velocity, camera pose,
 * executed substeps, frame time) and turns a started window into a JSON
 * report: simulation-time ratio, physical vs position-derived speed, camera
 * translation speed, camera→player distance and static-object approach with
 * screen projection.
 *
 * Diagnostic levers (all opt-in from the console):
 *  - cruise(kmh, headingDeg?) — overrides the player's linvel to a constant
 *    horizontal speed by intercepting physics.step. Never active by default.
 *  - throttle(fps) — rAF shim that quantizes frame delivery (Phase C FPS
 *    conditions) without touching the clock's safety limits.
 *  - videoStart()/videoStop() — MediaRecorder on a composited 2D canvas
 *    (game frame + the live audit panel), retrievable as base64 chunks.
 */

export interface MotionAuditHarness {
  simulation: Simulation;
  physics: RapierPhysicsAdapter;
  renderer: Renderer;
  clock: SimulationClock;
}

interface FrameSample {
  tReal: number;
  tick: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  camX: number;
  camY: number;
  camZ: number;
  fov: number;
  steps: number;
  frameMs: number;
  riding: boolean;
  grounded: boolean;
  // Reference object (NaN when unset): longitudinal distance remaining along
  // the approach axis, lateral offset, euclidean distance, NDC screen pos.
  refLong: number;
  refLat: number;
  refDist: number;
  refScreenX: number;
  refScreenY: number;
  refNdcH: number;
}

export interface MotionAuditReport {
  windowSec: number;
  simTimeRatio: number;
  /** Ratio against the per-frame dt the pipeline was FED (frameMs sum) —
   *  exact under forced pacing where wall time is distorted by the harness. */
  simTimeRatioFed: number;
  fedSec: number;
  simSteps: number;
  physicalSpeed: { meanMs: number; p50Ms: number; p95Ms: number; meanKmh: number };
  derivedRealTime: { meanMs: number; horizontalMeanMs: number; kmh: number };
  derivedSimTime: { meanMs: number };
  derivedFedTime: { meanMs: number; kmh: number };
  camera: {
    speedMeanMs: number;
    speedP95Ms: number;
    speedFedMs: number;
    playerDistanceMeanM: number;
    playerDistanceP95M: number;
    fovMeanDeg: number;
  };
  frame: {
    fpsMean: number;
    msP50: number;
    msP95: number;
    msP99: number;
    stepsPerFrameMean: number;
  };
  groundedFraction: number;
  discontinuities: number;
  refObject: {
    initialLongM: number;
    minLongM: number;
    timeToMinSec: number;
    approachSpeedMs: number;
    lateralM: number;
    screenXAtMin: number;
    screenYAtMin: number;
    ndcHeightAtMin: number;
    leftFov: boolean;
  } | null;
}

const MAX_SAMPLES = 7200; // ~2 min @ 60 fps

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return NaN;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((p / 100) * (sorted.length - 1))));
  return sorted[idx]!;
}

function bytesToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export class MotionAuditor {
  private harness: MotionAuditHarness | null = null;
  private readonly samples: FrameSample[] = [];
  private windowStartIdx = 0;
  private windowEndIdx = 0;
  private collecting = false;
  private t0Real = 0;

  private refPoint: { x: number; y: number; z: number; dirX: number; dirZ: number } | null = null;
  private refLeftFov = false;

  private cruiseMs: number | null = null;
  private cruiseHeadingRad = 0;
  private origPhysicsStep: ((dt: number) => void) | null = null;

  private readonly origRAF: (cb: FrameRequestCallback) => number;
  private patchedRAF: ((cb: FrameRequestCallback) => number) | null = null;
  private throttleFps: number | null = null;

  private recorder: MediaRecorder | null = null;
  private videoCanvas: HTMLCanvasElement | null = null;
  private videoCtx: CanvasRenderingContext2D | null = null;
  private videoChunks: Blob[] = [];
  private videoB64: string | null = null;
  private videoMime = '';
  private videoDrawHandle = 0;

  private readonly panel: HTMLDivElement;
  private readonly panelLines: HTMLDivElement[] = [];

  constructor(container: HTMLElement) {
    this.origRAF = window.requestAnimationFrame.bind(window);

    this.panel = document.createElement('div');
    this.panel.style.cssText =
      'position:absolute;top:8px;left:8px;z-index:60;background:rgba(8,12,18,0.85);' +
      'color:#d9e8f4;font:12px/1.5 ui-monospace,Menlo,monospace;padding:10px 12px;' +
      'border-radius:6px;white-space:pre;pointer-events:none;display:none;';
    for (let i = 0; i < 10; i++) {
      const line = document.createElement('div');
      this.panel.appendChild(line);
      this.panelLines.push(line);
    }
    container.appendChild(this.panel);
  }

  /** Wires the harness; called by GameApp.start when the audit flag is set. */
  attach(harness: MotionAuditHarness): void {
    this.harness = harness;
    (window as unknown as Record<string, unknown>).__motionAudit = this;
  }

  // ------------------------------------------------------------- windows --
  start(): void {
    this.windowStartIdx = this.samples.length;
    this.collecting = true;
    this.refLeftFov = false;
    this.t0Real = this.samples.length ? this.samples[this.samples.length - 1]!.tReal : 0;
    this.panel.style.display = 'block';
  }

  stop(): void {
    this.windowEndIdx = this.samples.length;
    this.collecting = false;
  }

  showPanel(visible: boolean): void {
    this.panel.style.display = visible ? 'block' : 'none';
  }

  // ------------------------------------------------------- reference obj --
  /** Places the approach-reference distM ahead of the current motion, offset
   *  lateralM to the left of the approach axis (piste-edge pole geometry);
   *  seated on the terrain via a physics raycast. */
  ref(distM = 60, headingDeg?: number, lateralM = 0): { x: number; y: number; z: number } {
    if (!this.harness) throw new Error('MotionAuditor: attach() pending');
    const { physics, simulation } = this.harness;
    const p = simulation.state.player.position;
    const v = simulation.state.player.velocity;
    const hSpeed = Math.hypot(v.x, v.z);
    const heading =
      headingDeg !== undefined
        ? (headingDeg * Math.PI) / 180
        : hSpeed > 0.5
          ? Math.atan2(v.x, -v.z)
          : simulation.state.player.yaw;
    const dirX = Math.sin(heading);
    const dirZ = -Math.cos(heading);
    const x = p.x + dirX * distM - dirZ * lateralM;
    const z = p.z + dirZ * distM + dirX * lateralM;
    const hit = physics.raycast(
      { x, y: p.y + 200, z },
      { x: 0, y: -1, z: 0 },
      600,
      simulation.playerBody,
    );
    const y = hit ? p.y + 200 - hit.distance : p.y;
    this.refPoint = { x, y, z, dirX, dirZ };
    this.refLeftFov = false;
    return { x, y, z };
  }

  refClear(): void {
    this.refPoint = null;
  }

  // -------------------------------------------------------------- cruise --
  /** Constant-speed override (diagnostic only): intercepts physics.step and
   *  re-writes the linvel to the cruise vector just before integration. */
  cruise(kmh: number | null, headingDeg?: number): void {
    if (!this.harness) throw new Error('MotionAuditor: attach() pending');
    const { physics, simulation } = this.harness;
    if (kmh === null) {
      if (this.origPhysicsStep) {
        physics.step = this.origPhysicsStep;
        this.origPhysicsStep = null;
      }
      this.cruiseMs = null;
      return;
    }
    const body = simulation.playerBody;
    if (headingDeg !== undefined) {
      this.cruiseHeadingRad = (headingDeg * Math.PI) / 180;
    } else {
      const v = physics.getLinvel(body);
      this.cruiseHeadingRad =
        Math.hypot(v.x, v.z) > 0.5 ? Math.atan2(v.x, -v.z) : simulation.state.player.yaw;
    }
    this.cruiseMs = kmh / 3.6;
    if (!this.origPhysicsStep) {
      this.origPhysicsStep = physics.step;
      const orig = this.origPhysicsStep.bind(physics);
      physics.step = (dt: number) => {
        const v = physics.getLinvel(body);
        // Vertical velocity stays physical (terrain follow) but capped so a
        // crest cannot accumulate launch energy under cruise.
        const vy = Math.min(Math.max(v.y, -35), 1.5);
        physics.setLinvel(body, {
          x: Math.sin(this.cruiseHeadingRad) * this.cruiseMs!,
          y: vy,
          z: -Math.cos(this.cruiseHeadingRad) * this.cruiseMs!,
        });
        orig(dt);
      };
    }
  }

  // ------------------------------------------------------------ throttle --
  /** Quantizes rAF delivery to ~fps (Phase C conditions). null restores. */
  throttle(fps: number | null): void {
    if (this.patchedRAF) {
      window.requestAnimationFrame = this.origRAF;
      this.patchedRAF = null;
    }
    this.throttleFps = fps;
    if (fps === null) return;
    const period = 1000 / fps;
    let last = -1e9;
    this.patchedRAF = (cb: FrameRequestCallback): number =>
      this.origRAF((now: number) => {
        if (now - last >= period * 0.9) {
          last = now;
          cb(now);
        } else {
          this.origRAF(cb);
        }
      });
    window.requestAnimationFrame = this.patchedRAF;
  }

  /** Kills the game's rAF chain for the rest of the session: measurements are
   *  pump-driven (the agent-browser window runs rAF-frozen when occluded and
   *  fires sporadic huge-delta frames when focus pings it), so the native
   *  loop would interleave ticks and pollute the windows. Page reload
   *  restores it. */
  suspendGameLoop(): void {
    window.requestAnimationFrame = () => 0;
  }

  // --------------------------------------------------------------- video --
  videoStart(): void {
    if (!this.harness || this.recorder) return;
    const src = this.harness.renderer.canvas;
    const w = Math.min(1280, src.width);
    const h = Math.round((src.height * w) / src.width);
    this.videoCanvas = document.createElement('canvas');
    this.videoCanvas.width = w;
    this.videoCanvas.height = h;
    this.videoCtx = this.videoCanvas.getContext('2d');
    if (!this.videoCtx) throw new Error('MotionAuditor: 2D context unavailable');
    const stream = this.videoCanvas.captureStream(30);
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    this.videoMime = mime;
    this.videoChunks = [];
    this.videoB64 = null;
    this.recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_000_000 });
    this.recorder.ondataavailable = (e: BlobEvent) => {
      if (e.data.size > 0) this.videoChunks.push(e.data);
    };
    this.recorder.start(250);
    const draw = (): void => {
      if (!this.recorder) return;
      this.videoDrawFrame();
      this.videoDrawHandle = this.origRAF(draw);
    };
    draw();
  }

  /** Composites one video frame (game canvas + audit panel text). Called by
   *  the startVideo loop and by external pumps — the agent-browser window
   *  runs rAF-frozen when occluded, so pumps drive the recording. */
  videoDrawFrame(): void {
    if (!this.harness || !this.videoCtx || !this.videoCanvas || !this.recorder) return;
    const src = this.harness.renderer.canvas;
    const ctx = this.videoCtx;
    ctx.drawImage(src, 0, 0, this.videoCanvas.width, this.videoCanvas.height);
    const lines = this.panelLines.map((l) => l.textContent ?? '');
    ctx.font = '13px ui-monospace, Menlo, monospace';
    ctx.fillStyle = 'rgba(8,12,18,0.75)';
    ctx.fillRect(8, 8, 460, 17 * lines.length + 10);
    ctx.fillStyle = '#d9e8f4';
    lines.forEach((t, i) => ctx.fillText(t, 14, 23 + i * 17));
  }

  videoStop(): Promise<{ bytes: number; mime: string }> {
    return new Promise((resolve, reject) => {
      const rec = this.recorder;
      if (!rec) {
        reject(new Error('MotionAuditor: no active recording'));
        return;
      }
      this.recorder = null;
      cancelAnimationFrame(this.videoDrawHandle);
      rec.onstop = () => {
        const blob = new Blob(this.videoChunks, { type: this.videoMime });
        blob
          .arrayBuffer()
          .then((buf) => {
            this.videoB64 = bytesToBase64(buf);
            resolve({ bytes: blob.size, mime: this.videoMime });
          })
          .catch(reject);
      };
      rec.stop();
    });
  }

  videoChunkCount(): number {
    return this.videoB64 ? Math.ceil(this.videoB64.length / 262144) : 0;
  }

  videoChunk(index: number): string {
    if (!this.videoB64) throw new Error('MotionAuditor: no finished video');
    return this.videoB64.slice(index * 262144, (index + 1) * 262144);
  }

  // ---------------------------------------------------------------- frame --
  /** One sample per rendered frame; called by GameApp.frame after render. */
  frame(
    nowMs: number,
    simulation: Simulation,
    clock: SimulationClock,
    renderer: Renderer,
    steps: number,
    frameDeltaSec: number,
  ): void {
    if (!this.harness) return;
    void clock;
    const s = simulation.state;
    const p = s.player;
    const cam = renderer.activeCamera;

    const sample: FrameSample = {
      tReal: nowMs / 1000,
      tick: s.tick,
      x: p.position.x,
      y: p.position.y,
      z: p.position.z,
      vx: p.velocity.x,
      vy: p.velocity.y,
      vz: p.velocity.z,
      camX: cam.position.x,
      camY: cam.position.y,
      camZ: cam.position.z,
      fov: cam.fov,
      steps,
      frameMs: frameDeltaSec * 1000,
      riding: s.transport.status === 'RIDING',
      grounded: p.grounded,
      refLong: NaN,
      refLat: NaN,
      refDist: NaN,
      refScreenX: NaN,
      refScreenY: NaN,
      refNdcH: NaN,
    };

    if (this.refPoint) {
      const ref = this.refPoint;
      const rx = ref.x - sample.x;
      const ry = ref.y - sample.y;
      const rz = ref.z - sample.z;
      sample.refLong = rx * ref.dirX + rz * ref.dirZ;
      sample.refLat = rx * -ref.dirZ + rz * ref.dirX;
      sample.refDist = Math.hypot(rx, ry, rz);
      const ndc = this.project(cam, ref.x, ref.y, ref.z);
      sample.refScreenX = ndc.x;
      sample.refScreenY = ndc.y;
      const top = this.project(cam, ref.x, ref.y + 2.5, ref.z);
      sample.refNdcH =
        Number.isFinite(top.y) && Number.isFinite(ndc.y) ? Math.abs(top.y - ndc.y) : NaN;
      if (!this.refLeftFov && Number.isFinite(ndc.x)) {
        if (Math.abs(ndc.x) > 1.05 || Math.abs(ndc.y) > 1.05 || ndc.z > 1) this.refLeftFov = true;
      }
    }

    this.samples.push(sample);
    if (this.samples.length > MAX_SAMPLES) this.samples.shift();
    this.updatePanel();
  }

  private project(
    cam: THREE.PerspectiveCamera,
    x: number,
    y: number,
    z: number,
  ): {
    x: number;
    y: number;
    z: number;
  } {
    const v = new THREE.Vector3(x, y, z).project(cam);
    return { x: v.x, y: v.y, z: v.z };
  }

  // --------------------------------------------------------------- panel --
  private rolling(count: number): FrameSample[] {
    const n = Math.min(count, this.samples.length);
    return n ? this.samples.slice(this.samples.length - n) : [];
  }

  private updatePanel(): void {
    if (this.panel.style.display === 'none') return;
    const win = this.collecting ? this.samples.slice(this.windowStartIdx) : [];
    const roll = this.rolling(90);
    const last = this.samples[this.samples.length - 1];
    if (!last) return;

    const hudKmh = Math.hypot(last.vx, last.vy, last.vz) * 3.6;
    let posKmh = NaN;
    let camKmh = NaN;
    if (roll.length >= 2) {
      const a = roll[0]!;
      const b = roll[roll.length - 1]!;
      const dt = b.tReal - a.tReal;
      if (dt > 0.2) {
        posKmh = (Math.hypot(b.x - a.x, b.z - a.z) / dt) * 3.6;
        camKmh = (Math.hypot(b.camX - a.camX, b.camZ - a.camZ) / dt) * 3.6;
      }
    }
    let ratio = NaN;
    if (win.length >= 2) {
      const a = win[0]!;
      const b = win[win.length - 1]!;
      const dtR = b.tReal - a.tReal;
      if (dtR > 0.3) ratio = ((b.tick - a.tick) * FIXED_DT) / dtR;
    }
    const frameList = this.rolling(120)
      .map((s) => s.frameMs)
      .sort((x, y) => x - y);

    const camDist = Math.hypot(last.camX - last.x, last.camZ - last.z);
    const lines = [
      `P12.5 MOTION AUDIT${this.recorder ? '  ● REC' : ''}`,
      `t_real ${(last.tReal - this.t0Real).toFixed(2)}s  t_sim ${(last.tick * FIXED_DT).toFixed(2)}s  ratio ${ratio.toFixed(3)}`,
      `HUD ${hudKmh.toFixed(1)} km/h · pos-der(real) ${posKmh.toFixed(1)} · cam ${camKmh.toFixed(1)}`,
      `cam-player ${camDist.toFixed(2)} m · fov ${last.fov.toFixed(1)}° · steps ${last.steps}`,
      `frame p50 ${percentile(frameList, 50).toFixed(1)}ms · p95 ${percentile(frameList, 95).toFixed(1)}ms`,
      Number.isFinite(last.refLong)
        ? `REF long ${last.refLong.toFixed(1)} m · lat ${last.refLat.toFixed(1)} m · dist ${last.refDist.toFixed(1)} m`
        : 'REF —',
      Number.isFinite(last.refScreenX)
        ? `REF screen x ${last.refScreenX.toFixed(2)} y ${last.refScreenY.toFixed(2)} · h ${last.refNdcH.toFixed(3)} ndc${this.refLeftFov ? ' · LEFT FOV' : ''}`
        : '',
      this.cruiseMs !== null
        ? `cruise ${(this.cruiseMs * 3.6).toFixed(0)} km/h @ ${((this.cruiseHeadingRad * 180) / Math.PI).toFixed(0)}°`
        : 'cruise off',
      this.throttleFps !== null ? `throttle ${this.throttleFps} fps` : 'throttle off',
    ];
    for (let i = 0; i < this.panelLines.length; i++) {
      this.panelLines[i]!.textContent = lines[i] ?? '';
    }
  }

  // -------------------------------------------------------------- report --
  report(): MotionAuditReport {
    const start = Math.max(0, this.windowStartIdx);
    const end = Math.min(this.samples.length, this.windowEndIdx || this.samples.length);
    const windowSamples = this.samples.slice(start, end);
    if (windowSamples.length < 2) throw new Error('MotionAuditor: empty window (start/stop first)');

    let sumDtReal = 0;
    let sumDtSim = 0;
    let sumFed = 0;
    let sumDisp3 = 0;
    let sumDispH = 0;
    let sumCamDisp = 0;
    let sumCamDt = 0;
    let sumCamFed = 0;
    let discontinuities = 0;
    let grounded = 0;
    let steps = 0;
    const speeds: number[] = [];
    const camSpeeds: number[] = [];
    const frameMs: number[] = [];
    const camDists: number[] = [];

    for (let i = 1; i < windowSamples.length; i++) {
      const a = windowSamples[i - 1]!;
      const b = windowSamples[i]!;
      const dtReal = b.tReal - a.tReal;
      if (dtReal <= 0 || dtReal > 0.5) continue;
      const dtSim = (b.tick - a.tick) * FIXED_DT;
      const disp = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      if (!a.riding || !b.riding || disp > 25) {
        discontinuities++;
        continue;
      }
      const dispH = Math.hypot(b.x - a.x, b.z - a.z);
      sumDtReal += dtReal;
      sumDtSim += dtSim;
      sumFed += b.frameMs / 1000;
      sumDisp3 += disp;
      sumDispH += dispH;
      steps += b.steps;
      speeds.push(Math.hypot(b.vx, b.vy, b.vz));
      frameMs.push(b.frameMs);
      if (b.grounded) grounded++;
      const camDisp = Math.hypot(b.camX - a.camX, b.camY - a.camY, b.camZ - a.camZ);
      if (camDisp < 30) {
        sumCamDisp += camDisp;
        sumCamDt += dtReal;
        sumCamFed += b.frameMs / 1000;
        camSpeeds.push(camDisp / dtReal);
      }
      camDists.push(Math.hypot(b.camX - b.x, b.camY - b.y, b.camZ - b.z));
    }

    speeds.sort((x, y) => x - y);
    camSpeeds.sort((x, y) => x - y);
    frameMs.sort((x, y) => x - y);
    camDists.sort((x, y) => x - y);

    // Reference object: closest-approach stats over the window.
    let refObject: MotionAuditReport['refObject'] = null;
    let refBest: {
      long: number;
      lat: number;
      dist: number;
      sx: number;
      sy: number;
      ndcH: number;
      t: number;
    } | null = null;
    let refFirst: { long: number; t: number } | null = null;
    let refLast: { long: number; t: number } | null = null;
    for (const s of windowSamples) {
      if (!Number.isFinite(s.refLong)) continue;
      if (!refFirst) refFirst = { long: s.refLong, t: s.tReal };
      refLast = { long: s.refLong, t: s.tReal };
      if (!refBest || s.refLong < refBest.long) {
        refBest = {
          long: s.refLong,
          lat: s.refLat,
          dist: s.refDist,
          sx: s.refScreenX,
          sy: s.refScreenY,
          ndcH: s.refNdcH,
          t: s.tReal,
        };
      }
    }
    if (refBest && refFirst && refLast) {
      const dt = refLast.t - refFirst.t;
      refObject = {
        initialLongM: refFirst.long,
        minLongM: refBest.long,
        timeToMinSec: refBest.t - refFirst.t,
        approachSpeedMs:
          dt > 0 ? (refFirst.long - refBest.long) / Math.max(refBest.t - refFirst.t, 1e-6) : NaN,
        lateralM: refBest.lat,
        screenXAtMin: refBest.sx,
        screenYAtMin: refBest.sy,
        ndcHeightAtMin: refBest.ndcH,
        leftFov: this.refLeftFov,
      };
    }

    const windowSec = windowSamples[windowSamples.length - 1]!.tReal - windowSamples[0]!.tReal;
    const derivedMs = sumDtReal > 0 ? sumDisp3 / sumDtReal : NaN;
    const derivedFedMs = sumFed > 0 ? sumDisp3 / sumFed : NaN;
    return {
      windowSec,
      simTimeRatio: sumDtReal > 0 ? sumDtSim / sumDtReal : NaN,
      simTimeRatioFed: sumFed > 0 ? sumDtSim / sumFed : NaN,
      fedSec: sumFed,
      simSteps: steps,
      physicalSpeed: {
        meanMs: speeds.reduce((acc, v) => acc + v, 0) / Math.max(speeds.length, 1),
        p50Ms: percentile(speeds, 50),
        p95Ms: percentile(speeds, 95),
        meanKmh: (speeds.reduce((acc, v) => acc + v, 0) / Math.max(speeds.length, 1)) * 3.6,
      },
      derivedRealTime: {
        meanMs: derivedMs,
        horizontalMeanMs: sumDtReal > 0 ? sumDispH / sumDtReal : NaN,
        kmh: derivedMs * 3.6,
      },
      derivedSimTime: { meanMs: sumDtSim > 0 ? sumDisp3 / sumDtSim : NaN },
      derivedFedTime: { meanMs: derivedFedMs, kmh: derivedFedMs * 3.6 },
      camera: {
        speedMeanMs: sumCamDt > 0 ? sumCamDisp / sumCamDt : NaN,
        speedP95Ms: percentile(camSpeeds, 95),
        speedFedMs: sumCamFed > 0 ? sumCamDisp / sumCamFed : NaN,
        playerDistanceMeanM: camDists.reduce((acc, v) => acc + v, 0) / Math.max(camDists.length, 1),
        playerDistanceP95M: percentile(camDists, 95),
        fovMeanDeg: windowSamples.reduce((acc, s) => acc + s.fov, 0) / windowSamples.length,
      },
      frame: {
        fpsMean: windowSec > 0 ? (windowSamples.length - 1) / windowSec : NaN,
        msP50: percentile(frameMs, 50),
        msP95: percentile(frameMs, 95),
        msP99: percentile(frameMs, 99),
        stepsPerFrameMean: steps / Math.max(windowSamples.length - 1, 1),
      },
      groundedFraction: grounded / Math.max(windowSamples.length - 1, 1),
      discontinuities,
      refObject,
    };
  }

  lastSample(): FrameSample | null {
    return this.samples.length ? this.samples[this.samples.length - 1]! : null;
  }

  /** Quick 2-s displacement probe over the most recent riding samples. */
  displacementOver(seconds: number): { meters3D: number; metersH: number; dtReal: number } {
    const end = this.samples.length - 1;
    let i = end;
    while (i > 0 && this.samples[end]!.tReal - this.samples[i]!.tReal < seconds) i--;
    const a = this.samples[i]!;
    const b = this.samples[end]!;
    return {
      meters3D: Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z),
      metersH: Math.hypot(b.x - a.x, b.z - a.z),
      dtReal: b.tReal - a.tReal,
    };
  }
}
