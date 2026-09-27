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
    gl_PointSize = aSize * (240.0 / depth);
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
    gl_FragColor = vec4(uColor, falloff * vAlpha * vFade);
  }
`;

export interface SprayEmit {
  /** World-space origin (board tail). */
  origin: THREE.Vector3;
  /** Rider velocity (m/s) — the spray inherits a fraction of it, mirrored. */
  velocity: THREE.Vector3;
  /** 0..1 intensity. */
  strength: number;
  /** 0..1 carve curtain: a loaded edge throws a sheet of snow outward. */
  curtain?: number;
  /** Outside of the turn (world, unit): where the curtain is thrown. */
  outward?: THREE.Vector3;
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

  constructor() {
    this.positions = new Float32Array(MAX_PARTICLES * 3);
    this.alphas = new Float32Array(MAX_PARTICLES);
    this.sizes = new Float32Array(MAX_PARTICLES);
    // park unused particles far below the world
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.positions[i * 3 + 1] = -1e6;
      this.particles.push({ life: 0, maxLife: 1, vx: 0, vy: 0, vz: 0, size: 1 });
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

  /**
   * Advances particle life; emits a burst when emit is provided (the Renderer
   * already gates on strength and passes null for the idle case). When the
   * pool is fully dead and nothing emits, this skips the whole loop — the
   * death frame already pushed the cleared attributes to the GPU once.
   */
  update(dt: number, emit: SprayEmit | null): void {
    if (emit) {
      const count = Math.min(11, Math.ceil(emit.strength * 6 + (emit.curtain ?? 0) * 5));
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
      const drag = 1 - Math.min(0.9, 1.6 * dt);
      p.vx *= drag;
      p.vz *= drag;
      this.positions[i * 3] = this.positions[i * 3]! + p.vx * dt;
      this.positions[i * 3 + 1] = this.positions[i * 3 + 1]! + p.vy * dt;
      this.positions[i * 3 + 2] = this.positions[i * 3 + 2]! + p.vz * dt;
      const t = p.life / p.maxLife;
      this.alphas[i] = Math.min(1, t * 1.6) * 0.4;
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
      p.maxLife = 0.24 + r() * 0.22 + curtain * 0.35;
      p.life = p.maxLife;
      const spread = 0.3;
      this.positions[i * 3] = emit.origin.x + (r() - 0.5) * spread;
      this.positions[i * 3 + 1] = emit.origin.y + 0.05 + r() * 0.1;
      this.positions[i * 3 + 2] = emit.origin.z + (r() - 0.5) * spread;
      const inherit = 0.22 + r() * 0.2;
      p.vx = -emit.velocity.x * inherit + (r() - 0.5) * 2.2;
      p.vy = 0.65 + r() * 1.45 + curtain * (0.8 + r() * 1.6);
      p.vz = -emit.velocity.z * inherit + (r() - 0.5) * 2.2;
      if (emit.outward && curtain > 0) {
        const throwMs = curtain * (2.5 + r() * 3.5);
        p.vx += emit.outward.x * throwMs;
        p.vz += emit.outward.z * throwMs;
      }
      p.size = 0.22 + r() * 0.3 + emit.strength * 0.12 + curtain * 0.25;
      this.sizes[i] = p.size;
      this.alphas[i] = 0.4;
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
