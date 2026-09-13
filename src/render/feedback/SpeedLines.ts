import { speedLinesIntensity } from '../cameras/cameraTuning';

/**
 * High-speed radial lines overlay (canvas 2D). Visibility follows the speed
 * curve; drawing is cheap and clears itself when disabled or slow.
 */
export class SpeedLines {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx2d: CanvasRenderingContext2D | null;

  constructor(parent: HTMLElement) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'speed-lines';
    parent.appendChild(this.canvas);
    this.ctx2d = this.canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', this.resize);
  }

  private readonly resize = (): void => {
    this.canvas.width = window.innerWidth;
    this.canvas.height = window.innerHeight;
  };

  /** One frame: intensity 0 → clears. Lines radiate from the screen center. */
  update(enabled: boolean, speedKmh: number): void {
    const ctx = this.ctx2d;
    if (!ctx) return;
    const intensity = enabled ? speedLinesIntensity(speedKmh) : 0;
    const { width, height } = this.canvas;
    ctx.clearRect(0, 0, width, height);
    if (intensity <= 0.01) return;

    const cx = width / 2;
    const cy = height / 2;
    const maxRadius = Math.hypot(cx, cy);
    const count = Math.round(14 + intensity * 22);
    ctx.save();
    ctx.strokeStyle = `rgba(255, 255, 255, ${0.05 + intensity * 0.12})`;
    ctx.lineWidth = 1 + intensity;
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      // Ring near the edges, streaking outward — motion passes "by" the camera.
      const r0 = maxRadius * (0.55 + Math.random() * 0.25);
      const r1 = Math.min(maxRadius * 1.05, r0 + maxRadius * (0.12 + intensity * 0.25));
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * r0, cy + Math.sin(angle) * r0);
      ctx.lineTo(cx + Math.cos(angle) * r1, cy + Math.sin(angle) * r1);
      ctx.stroke();
    }
    ctx.restore();
  }

  dispose(): void {
    window.removeEventListener('resize', this.resize);
    this.canvas.remove();
  }
}
