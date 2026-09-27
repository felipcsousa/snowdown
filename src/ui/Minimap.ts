export interface MinimapPlayer {
  x: number;
  z: number;
  /** Heading in radians; zero faces north (world -Z). */
  heading: number;
}

export interface MinimapPath {
  id: string;
  points: Array<{ x: number; z: number }>;
  /** Stroke color (trail-map difficulty); defaults by kind. */
  color?: string;
}

/** Static trail-map landmarks drawn under the paths. */
export interface MinimapLandmark {
  kind: 'lake' | 'village';
  x: number;
  z: number;
  rx: number;
  rz: number;
}

const WIDTH = 230;
const HEIGHT = 190;
const MARGIN = 14;
const REDRAW_DISTANCE = 0.5;
const REDRAW_INTERVAL_MS = 250;

/** Lightweight, north-up world map rendered independently of WebGL. */
export class Minimap {
  private readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D | null;
  private player: MinimapPlayer = { x: 0, z: 0, heading: 0 };
  private pistes: MinimapPath[] = [];
  private lifts: MinimapPath[] = [];
  private bounds = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
  private lastDrawn: { x: number; z: number } | null = null;
  private lastDrawMs = -Infinity;
  private landmarks: MinimapLandmark[] = [];

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'minimap';
    this.canvas = document.createElement('canvas');
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.canvas.setAttribute('aria-label', 'Mapa da montanha');
    this.canvas.setAttribute('role', 'img');
    this.context = this.canvas.getContext('2d');
    this.root.appendChild(this.canvas);
    container.appendChild(this.root);
  }

  update(player: MinimapPlayer, pistes: MinimapPath[], lifts: MinimapPath[]): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const moved =
      !this.lastDrawn ||
      Math.hypot(player.x - this.lastDrawn.x, player.z - this.lastDrawn.z) > REDRAW_DISTANCE;
    if (!moved && now - this.lastDrawMs < REDRAW_INTERVAL_MS) return;

    this.player = player;
    this.pistes = pistes;
    this.lifts = lifts;
    this.recomputeBounds();
    this.draw();
    this.lastDrawn = { x: player.x, z: player.z };
    this.lastDrawMs = now;
  }

  setLandmarks(landmarks: MinimapLandmark[]): void {
    this.landmarks = landmarks;
  }

  dispose(): void {
    this.root.remove();
  }

  private recomputeBounds(): void {
    const points = [
      ...this.pistes.flatMap((path) => path.points),
      ...this.lifts.flatMap((path) => path.points),
    ];
    if (points.length === 0) {
      this.bounds = {
        minX: this.player.x - 1,
        maxX: this.player.x + 1,
        minZ: this.player.z - 1,
        maxZ: this.player.z + 1,
      };
      return;
    }
    let minX = Math.min(...points.map((point) => point.x));
    let maxX = Math.max(...points.map((point) => point.x));
    let minZ = Math.min(...points.map((point) => point.z));
    let maxZ = Math.max(...points.map((point) => point.z));
    if (maxX === minX) {
      minX -= 1;
      maxX += 1;
    }
    if (maxZ === minZ) {
      minZ -= 1;
      maxZ += 1;
    }
    this.bounds = { minX, maxX, minZ, maxZ };
  }

  private map(x: number, z: number): { x: number; y: number } {
    const width = WIDTH - MARGIN * 2;
    const height = HEIGHT - MARGIN * 2;
    const scale = Math.min(
      width / (this.bounds.maxX - this.bounds.minX),
      height / (this.bounds.maxZ - this.bounds.minZ),
    );
    return {
      x:
        MARGIN +
        (x - this.bounds.minX) * scale +
        (width - (this.bounds.maxX - this.bounds.minX) * scale) / 2,
      y:
        HEIGHT -
        MARGIN -
        (z - this.bounds.minZ) * scale -
        (height - (this.bounds.maxZ - this.bounds.minZ) * scale) / 2,
    };
  }

  private draw(): void {
    const ctx = this.context;
    if (!ctx) return;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    const bg = ctx.createLinearGradient(0, 0, 0, HEIGHT);
    bg.addColorStop(0, 'rgba(236, 244, 252, 0.92)');
    bg.addColorStop(1, 'rgba(214, 228, 244, 0.92)');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const mark of this.landmarks) {
      const c = this.map(mark.x, mark.z);
      const e = this.map(mark.x + mark.rx, mark.z + mark.rz);
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, Math.abs(e.x - c.x), Math.abs(e.y - c.y), 0, 0, Math.PI * 2);
      ctx.fillStyle =
        mark.kind === 'lake' ? 'rgba(120, 190, 240, 0.85)' : 'rgba(150, 110, 80, 0.35)';
      ctx.fill();
    }
    for (const piste of this.pistes) this.drawPath(ctx, piste.points, 'rgba(255,255,255,0.95)', 6);
    for (const piste of this.pistes)
      this.drawPath(ctx, piste.points, piste.color ?? '#55a9e6', 3.5);
    ctx.setLineDash([4, 3]);
    for (const lift of this.lifts) this.drawPath(ctx, lift.points, lift.color ?? '#d9302a', 1.6);
    ctx.setLineDash([]);

    const rider = this.map(this.player.x, this.player.z);
    ctx.save();
    ctx.translate(rider.x, rider.y);
    // Heading uses atan2(vx, -vz): north is canvas up, so rotate by heading.
    ctx.rotate(this.player.heading);
    ctx.fillStyle = '#ff5a14';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6, 7);
    ctx.lineTo(0, 4);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.restore();
  }

  private drawPath(
    ctx: CanvasRenderingContext2D,
    points: Array<{ x: number; z: number }>,
    color: string,
    width: number,
  ): void {
    if (points.length === 0) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    const first = this.map(points[0]!.x, points[0]!.z);
    ctx.moveTo(first.x, first.y);
    for (const point of points.slice(1)) {
      const mapped = this.map(point.x, point.z);
      ctx.lineTo(mapped.x, mapped.y);
    }
    ctx.stroke();
  }
}
