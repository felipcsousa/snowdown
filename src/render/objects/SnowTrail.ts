import * as THREE from 'three';

/**
 * Board track in the snow: a ribbon laid along the board's contact point.
 * A clean carve cuts a thin groove; skidding/braking scrapes a wide, brighter
 * swath. Points live in a ring buffer and fade with age; airborne stretches,
 * lift rides and teleports break the ribbon. Pure presentation — fed by the
 * Renderer from the interpolated simulation state.
 */

/** Ring capacity (points). At SPACING_M this is ~180 m of track. */
const MAX_POINTS = 720;
/** Distance between samples (m). */
const SPACING_M = 0.25;
/** Seconds a track stays before it has fully faded. */
const LIFE_SEC = 25;
/** Jump bigger than this between samples = teleport/respawn → break. */
const BREAK_DIST_M = 4;
/** Lift above the snow along the normal (m) — clears the corduroy relief. */
const LIFT_M = 0.03;

export interface TrailSample {
  grounded: boolean;
  /** Board contact on the snow (world). */
  point: THREE.Vector3;
  /** Snow normal at the contact. */
  normal: THREE.Vector3;
  /** Board lateral axis (world): the track spreads across it. */
  lateral: THREE.Vector3;
  speedMs: number;
  /** 0 = pure carve, 1 = full sideslip (BoardState.skidRatio). */
  skid: number;
  /** Held brake 0..1. */
  brake: number;
  /** 0..1: how loose the snow under the board is (new snow on the piste,
   *  powder off it). The board sinks in: a wider, deeper trench. */
  soft?: number;
}

/** Track width (m): groove when carving, scrape when skidding/braking; in
 *  loose snow the whole board ploughs a trench. */
export function trailWidthM(skid: number, brake: number, soft = 0): number {
  const scrape = Math.min(1, Math.max(skid, brake));
  return 0.2 + scrape * 0.9 + soft * 0.16 * (1 - scrape);
}

/** Track opacity at birth: a scrape reads stronger than a thin groove. */
export function trailAlpha(skid: number, brake: number, ageSec: number, soft = 0): number {
  const scrape = Math.min(1, Math.max(skid, brake));
  // A wide scrape is smooth, polished snow — subtler than a cut groove; a
  // trench in loose snow holds a deeper shade than either.
  const birth = Math.min(0.85, 0.62 - scrape * 0.3 + soft * 0.2);
  const t = Math.min(1, Math.max(0, ageSec / LIFE_SEC));
  return birth * (1 - t * t);
}

export class SnowTrail {
  readonly mesh: THREE.Mesh;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly positions = new Float32Array(MAX_POINTS * 2 * 3);
  private readonly alphas = new Float32Array(MAX_POINTS * 2);
  /** Per point: birth time, scrape amount, and whether it continues the previous point. */
  private readonly born = new Float64Array(MAX_POINTS);
  private readonly scrape = new Float32Array(MAX_POINTS);
  private readonly soft = new Float32Array(MAX_POINTS);
  /** How fast tracks age (1 = dry air): falling snow fills them in. */
  private fillRate = 1;
  private readonly linked = new Uint8Array(MAX_POINTS);
  private readonly index = new Uint32Array(MAX_POINTS * 6);
  private head = 0;
  private count = 0;
  private clock = 0;
  private readonly last = new THREE.Vector3();
  private hasLast = false;
  private readonly side = new THREE.Vector3();

  constructor() {
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setIndex(new THREE.BufferAttribute(this.index, 1));
    this.geometry.setDrawRange(0, 0);
    const material = new THREE.ShaderMaterial({
      // Winding depends on which way the board lateral points: draw both.
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      uniforms: { uColor: { value: new THREE.Color(0x7f98c2) } },
      vertexShader: /* glsl */ `
        attribute float aAlpha;
        varying float vAlpha;
        varying vec2 vEdge;
        void main() {
          vAlpha = aAlpha;
          vEdge = vec2(mod(float(gl_VertexID), 2.0), 0.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vAlpha;
        varying vec2 vEdge;
        void main() {
          // Groove in the middle, a bright lip of pushed-up snow at the
          // edges, feathered out into the corduroy.
          float across = abs(vEdge.x - 0.5) * 2.0;
          float lip = smoothstep(0.55, 0.85, across);
          vec3 col = mix(uColor, vec3(1.0), lip * 0.85);
          float a = vAlpha * (1.0 - smoothstep(0.85, 1.0, across));
          if (a < 0.01) discard;
          gl_FragColor = vec4(col, a);
          #include <colorspace_fragment>
        }
      `,
    });
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = 'snow-trail';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
  }

  /** Weather: falling snow (0..1) fills the tracks in up to three times
   *  as fast. */
  setSnowfall(snowfall: number): void {
    this.fillRate = 1 + 2 * Math.min(1, Math.max(0, snowfall));
  }

  update(dtSec: number, sample: TrailSample | null): void {
    this.clock += dtSec * this.fillRate;
    if (!sample || !sample.grounded || sample.speedMs < 1) {
      this.hasLast = false;
    } else {
      const d = this.hasLast ? sample.point.distanceTo(this.last) : 0;
      if (this.hasLast && d > BREAK_DIST_M) this.hasLast = false;
      if (!this.hasLast || d >= SPACING_M) this.push(sample, this.hasLast);
    }
    this.refreshAlpha();
  }

  private push(s: TrailSample, linked: boolean): void {
    const i = this.head;
    const soft = Math.min(1, Math.max(0, s.soft ?? 0));
    const half = trailWidthM(s.skid, s.brake, soft) / 2;
    // Across the track: the board lateral flattened onto the snow plane.
    this.side.copy(s.lateral).addScaledVector(s.normal, -s.lateral.dot(s.normal)).normalize();
    const base = i * 6;
    const lx = s.point.x + s.normal.x * LIFT_M;
    const ly = s.point.y + s.normal.y * LIFT_M;
    const lz = s.point.z + s.normal.z * LIFT_M;
    this.positions[base] = lx - this.side.x * half;
    this.positions[base + 1] = ly - this.side.y * half;
    this.positions[base + 2] = lz - this.side.z * half;
    this.positions[base + 3] = lx + this.side.x * half;
    this.positions[base + 4] = ly + this.side.y * half;
    this.positions[base + 5] = lz + this.side.z * half;
    this.born[i] = this.clock;
    this.scrape[i] = Math.min(1, Math.max(s.skid, s.brake));
    this.soft[i] = soft;
    this.linked[i] = linked ? 1 : 0;
    this.head = (i + 1) % MAX_POINTS;
    this.count = Math.min(MAX_POINTS, this.count + 1);
    this.last.copy(s.point);
    this.hasLast = true;
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    this.rebuildIndex();
  }

  /** Quads between consecutive, linked points (oldest → newest). */
  private rebuildIndex(): void {
    let n = 0;
    const start = (this.head - this.count + MAX_POINTS) % MAX_POINTS;
    for (let k = 1; k < this.count; k++) {
      const b = (start + k) % MAX_POINTS;
      if (!this.linked[b]) continue;
      const a = (b - 1 + MAX_POINTS) % MAX_POINTS;
      const a0 = a * 2;
      const b0 = b * 2;
      this.index[n++] = a0;
      this.index[n++] = b0;
      this.index[n++] = a0 + 1;
      this.index[n++] = a0 + 1;
      this.index[n++] = b0;
      this.index[n++] = b0 + 1;
    }
    (this.geometry.index as THREE.BufferAttribute).needsUpdate = true;
    this.geometry.setDrawRange(0, n);
  }

  private refreshAlpha(): void {
    if (this.count === 0) return;
    for (let i = 0; i < MAX_POINTS; i++) {
      const age = this.clock - this.born[i]!;
      const a =
        i < this.count || this.count === MAX_POINTS
          ? trailAlpha(this.scrape[i]!, 0, age, this.soft[i]!)
          : 0;
      this.alphas[i * 2] = a;
      this.alphas[i * 2 + 1] = a;
    }
    (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.removeFromParent();
  }
}
