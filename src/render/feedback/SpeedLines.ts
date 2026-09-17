import { speedLinesIntensity } from '../cameras/cameraTuning';
import { Rng } from '../../simulation/Rng';

/**
 * High-speed radial lines overlay (canvas 2D). Visibility follows the speed
 * curve; drawing is cheap and clears itself when disabled or slow.
 *
 * The streaks live in a persistent pool driven by a SEEDED RNG (fixed seed,
 * same mulberry32 as the simulation): each streak drifts outward frame to
 * frame and respawns on expiry, so the field reads as continuous motion
 * passing "by" the camera instead of per-frame noise.
 */

/** Pool size — drawn count still scales with intensity below. */
const STREAK_COUNT = 48;
/** Fixed seed: the streak field is identical every session (presentation only). */
const STREAK_SEED = 0x51eed;
/** Backing store cap: crisp enough for streaks, cheap on 4K panels. */
const MAX_DPR = 1.5;
/** Normalized radius where streaks spawn / die (1 = screen corner radius). */
const RADIUS_MIN = 0.5;
const RADIUS_MAX = 1.08;

interface Streak {
  angle: number;
  /** Normalized distance from the screen center. */
  radius: number;
  /** Outward drift, normalized units per second. */
  speed: number;
}

export class SpeedLines {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx2d: CanvasRenderingContext2D | null;
  private readonly rng = new Rng(STREAK_SEED);
  private readonly streaks: Streak[] = [];
  private readonly resizeObserver: ResizeObserver;
  private cssWidth = 1;
  private cssHeight = 1;
  /** True while the canvas is known-clear (skips redundant clears). */
  private cleared = true;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'speed-lines';
    parent.appendChild(this.canvas);
    this.ctx2d = this.canvas.getContext('2d');
    for (let i = 0; i < STREAK_COUNT; i++) {
      const streak: Streak = { angle: 0, radius: 0, speed: 0 };
      this.respawnStreak(streak);
      // Spread the initial field across the whole band so frame 1 is full.
      streak.radius = RADIUS_MIN + this.rng.next() * (RADIUS_MAX - RADIUS_MIN);
      this.streaks.push(streak);
    }
    this.resize();
    // Parent-first sizing (the canvas is inset:0 inside it), window fallback.
    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(parent);
    window.addEventListener('resize', this.resize);
  }

  private readonly resize = (): void => {
    const parent = this.canvas.parentElement;
    this.cssWidth = Math.max(1, parent?.clientWidth ?? window.innerWidth);
    this.cssHeight = Math.max(1, parent?.clientHeight ?? window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    this.canvas.width = Math.round(this.cssWidth * dpr);
    this.canvas.height = Math.round(this.cssHeight * dpr);
    // Draw in CSS pixels regardless of the backing store density.
    this.ctx2d?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.cleared = false; // fresh backing store needs one clear
  };

  private respawnStreak(streak: Streak): void {
    streak.angle = this.rng.next() * Math.PI * 2;
    streak.radius = RADIUS_MIN + this.rng.next() * 0.15;
    streak.speed = 0.6 + this.rng.next() * 0.8;
  }

  /**
   * One frame: intensity 0 clears once and skips all work; otherwise the
   * streak pool advances (dt-driven) and the visible subset is redrawn.
   */
  update(enabled: boolean, speedKmh: number, dtSec: number): void {
    const ctx = this.ctx2d;
    if (!ctx) return;
    const intensity = enabled ? speedLinesIntensity(speedKmh) : 0;
    if (intensity <= 0.01) {
      if (!this.cleared) {
        ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
        this.cleared = true;
      }
      return;
    }
    this.cleared = false;

    const dt = Math.min(dtSec, 0.05);
    // Outward drift scales with intensity: slow cruise = lazy drift, full
    // speed = violent rush past the camera.
    const drift = (0.35 + intensity * 0.9) * dt;
    for (const streak of this.streaks) {
      streak.radius += streak.speed * drift;
      if (streak.radius > RADIUS_MAX) this.respawnStreak(streak);
    }

    const width = this.cssWidth;
    const height = this.cssHeight;
    const cx = width / 2;
    const cy = height / 2;
    const maxRadius = Math.hypot(cx, cy);
    const count = Math.round(14 + intensity * 34);
    const length = maxRadius * (0.1 + intensity * 0.22);
    ctx.clearRect(0, 0, width, height);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.05 + intensity * 0.12})`;
    ctx.lineWidth = 1 + intensity;
    for (let i = 0; i < count; i++) {
      const streak = this.streaks[i]!;
      // Fade in as the streak clears the mid ring — no popping on respawn.
      const fade = Math.min(1, (streak.radius - (RADIUS_MIN - 0.05)) * 6);
      if (fade <= 0) continue;
      ctx.globalAlpha = fade;
      const cos = Math.cos(streak.angle);
      const sin = Math.sin(streak.angle);
      const r0 = streak.radius * maxRadius;
      const r1 = Math.min(RADIUS_MAX * maxRadius, r0 + length);
      ctx.beginPath();
      ctx.moveTo(cx + cos * r0, cy + sin * r0);
      ctx.lineTo(cx + cos * r1, cy + sin * r1);
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    window.removeEventListener('resize', this.resize);
    this.canvas.remove();
  }
}
