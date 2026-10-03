import * as THREE from 'three';

/**
 * Carve spray (dream-loop fidelity pass): a small pooled Points cloud that
 * kicks up powder behind the board's tail while carving. Pure presentation —
 * the Renderer feeds it origin/velocity/strength derived from the interpolated
 * simulation state; it owns no gameplay data.
 */

const MAX_PARTICLES = 480;

interface Particle {
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  /** Peak opacity: a board running straight only dusts the snow. */
  alpha: number;
}

const VERTEX = /* glsl */ `
  attribute float aAlpha;
  attribute float aSize;
  varying float vAlpha;
  varying float vFade;
  void main() {
    vAlpha = aAlpha;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(1.0, -mvPosition.z);
    // Near-lens fade: sizeAttenuation blows close particles into screen-covering
    // blobs that whiteout the frame when the chase camera sits in the spray.
    vFade = smoothstep(1.2, 4.2, depth);
    gl_PointSize = aSize * (360.0 / depth);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const FRAGMENT = /* glsl */ `
  varying float vAlpha;
  varying float vFade;
  uniform vec3 uColor;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float falloff = smoothstep(0.5, 0.12, d);
    if (falloff * vAlpha * vFade < 0.01) discard;
    // White powder on white snow is invisible: every puff is a small lit
    // ball — sky-shaded underside, crown brighter than the groomed piste.
    float crown = smoothstep(0.78, 0.22, gl_PointCoord.y);
    vec3 col = mix(uColor * vec3(0.55, 0.66, 0.9), uColor * 1.35, crown);
    gl_FragColor = vec4(col, falloff * vAlpha * vFade);
  }
`;

export interface SprayEmit {
  /** World-space origin (board tail). */
  origin: THREE.Vector3;
  /** Rider velocity (m/s) — the spray leaves with a fraction of it. */
  velocity: THREE.Vector3;
  /** 0..1 intensity. */
  strength: number;
  /** 0..1 carve curtain: a loaded edge throws a sheet of snow outward. */
  curtain?: number;
  /** Outside of the turn (world, unit): where the curtain is thrown. */
  outward?: THREE.Vector3;
  /** 0..1: how loose the snow under the board is. Powder is thrown in
   *  bigger clouds that hang in the air. */
  soft?: number;
}

export class SnowSpray {
  readonly points: THREE.Points;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly positions: Float32Array;
  private readonly alphas: Float32Array;
  private readonly sizes: Float32Array;
  private readonly particles: Particle[] = [];
  private readonly rng = Math.random;
  /** Live particles — drives the idle early-out (no loop, no GPU upload). */
  private alive = 0;
  /** Wind on the thrown snow (m/s, world xz). */
  private windX = 0;
  private windZ = 0;

  constructor() {
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.alphas = new Float32Array(MAX_PARTICLES);
    this.sizes = new Float32Array(MAX_PARTICLES);
    // park unused particles far below the world
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.positions[i * 3 + 1] = -1e6;
      this.particles.push({ life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, size: 1, alpha: 0 });
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    this.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e9);

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uColor: { value: new THREE.Color(0xffffff) } },
      transparent: true,
      depthWrite: false,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.name = 'carve-spray';
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  /** Weather: the wind carries the plume off (m/s, world xz). */
  setWind(x: number, z: number): void {
    this.windX = x;
    this.windZ = z;
  }

  /**
   * Advances particle life; emits a burst when emit is provided (the Renderer
   * already gates on strength and passes null for the idle case). When the
   * pool is fully dead and nothing emits, this skips the whole loop — the
   * death frame already pushed the cleared attributes to the GPU once.
   */
  update(dt: number, emit: SprayEmit | null): void {
    if (emit) {
      const soft = emit.soft ?? 0;
      const count = Math.min(
        11 + Math.round(5 * soft),
        Math.ceil((emit.strength * 6 + (emit.curtain ?? 0) * 5) * (1 + 0.6 * soft)),
      );
      for (let n = 0; n < count; n++) this.spawn(emit);
    }
    if (this.alive === 0 && !emit) return;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i]!;
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        this.alive -= 1;
        this.alphas[i] = 0;
        this.positions[i * 3 + 1] = -1e6;
        continue;
      }
      // gravity + drag
      p.vy -= 6.5 * dt;
      // Drag pulls the snow toward the air's own speed: in a wind the plume
      // is carried off instead of hanging where it was thrown.
      const drag = Math.min(0.9, 2.6 * dt);
      p.vx += (this.windX - p.vx) * drag;
      p.vz += (this.windZ - p.vz) * drag;
      this.positions[i * 3] = this.positions[i * 3]! + p.vx * dt;
      this.positions[i * 3 + 1] = this.positions[i * 3 + 1]! + p.vy * dt;
      this.positions[i * 3 + 2] = this.positions[i * 3 + 2]! + p.vz * dt;
      const t = p.life / p.maxLife;
      this.alphas[i] = Math.min(1, t * 1.6) * p.alpha;
      this.sizes[i] = p.size * (1.6 - t * 0.8);
    }
    (this.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aAlpha') as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.getAttribute('aSize') as THREE.BufferAttribute).needsUpdate = true;
  }

  private spawn(emit: SprayEmit): void {
    // round-robin over the pool: find a dead slot from the front
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i]!;
      if (p.life > 0) continue;
      const r = this.rng;
      const curtain = emit.curtain ?? 0;
      const soft = emit.soft ?? 0;
      p.maxLife = 0.3 + r() * 0.26 + curtain * 0.4 + soft * (0.15 + r() * 0.3);
      p.life = p.maxLife;
      const spread = 0.3;
      this.positions[i * 3] = emit.origin.x + (r() - 0.5) * spread;
      this.positions[i * 3 + 1] = emit.origin.y + 0.05 + r() * 0.1;
      this.positions[i * 3 + 2] = emit.origin.z + (r() - 0.5) * spread;
      // Thrown snow leaves WITH the board and is then braked by the air: it
      // trails the rider as a plume. (Launched backwards it was gone past
      // the chase lens within a few frames at any real speed.)
      const inherit = 0.55 + r() * 0.3;
      p.vx = emit.velocity.x * inherit + (r() - 0.5) * 2.2;
      // How hard the snow is being worked: a flat-running board keeps a
      // faint, low dust at its tail; only a loaded edge or a skid throws a
      // plume — otherwise the puffs rise between the lens and the rider and
      // read as the rider flickering.
      const effort = Math.min(1, Math.max(0, (emit.strength - 0.15) / 0.45) + curtain);
      p.vy =
        0.25 +
        r() * 0.5 +
        effort * (0.5 + r() * 1.0) * (1 + 0.5 * soft) +
        curtain * (0.8 + r() * 1.6);
      p.vz = emit.velocity.z * inherit + (r() - 0.5) * 2.2;
      if (emit.outward && curtain > 0) {
        const throwMs = curtain * (2.5 + r() * 3.5);
        p.vx += emit.outward.x * throwMs;
        p.vz += emit.outward.z * throwMs;
      }
      p.size =
        ((0.26 + r() * 0.34) * (0.6 + 0.4 * effort) + emit.strength * 0.16 + curtain * 0.3) *
        (1 + 0.45 * soft);
      this.sizes[i] = p.size;
      p.alpha = 0.16 + 0.46 * effort;
      this.alphas[i] = p.alpha;
      this.alive += 1;
      return;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.points.removeFromParent();
  }
}
