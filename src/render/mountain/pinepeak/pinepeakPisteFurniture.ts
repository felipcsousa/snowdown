import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PisteProfile } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { wrapPi } from '../../../simulation/math';
import type { MountainDefinition } from '../../../simulation/mountain/MountainDefinition';
import { VILLAGE, VILLAGE_ARCH_Z } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { byId } from '../../../simulation/mountain/pinepeak/pisteCatalog';
import { difficultyColor, difficultyCss } from '../../difficultyPalette';
import {
  NET_HEIGHT_M,
  type SafetyNet,
} from '../../../simulation/mountain/pinepeak/pinepeakFeatures';
import { mirrorSafeBackface } from '../mirrorSafeBackface';

/**
 * Piste furniture from the trail-map reference: orange edge poles with round
 * difficulty-colored tops, orange safety netting on the outside of tight
 * bends, start banners over each piste and the FINISH arch in the village.
 * Solid pole positions are shared with the obstacle bake; flag cloth stays flexible.
 */

const POLE_SPACING_M = 38;

function edgeFrames(
  profile: PisteProfile,
): Array<{ x: number; z: number; nx: number; nz: number; curv: number; s: number }> {
  const out: Array<{ x: number; z: number; nx: number; nz: number; curv: number; s: number }> = [];
  const pts = profile.samples;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 3)]!;
    const b = pts[Math.min(pts.length - 1, i + 3)]!;
    const tx = b.x - a.x;
    const tz = b.z - a.z;
    const len = Math.hypot(tx, tz) || 1;
    // Signed curvature from heading change across ±6 samples.
    const a2 = pts[Math.max(0, i - 6)]!;
    const b2 = pts[Math.min(pts.length - 1, i + 6)]!;
    const h0 = Math.atan2(pts[i]!.x - a2.x, pts[i]!.z - a2.z);
    const h1 = Math.atan2(b2.x - pts[i]!.x, b2.z - pts[i]!.z);
    const dh = wrapPi(h1 - h0);
    out.push({ x: pts[i]!.x, z: pts[i]!.z, nx: -tz / len, nz: tx / len, curv: dh, s: pts[i]!.s });
  }
  return out;
}

function netTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 64, 64);
  ctx.strokeStyle = '#ff5a14';
  ctx.lineWidth = 5;
  ctx.beginPath();
  for (let i = -64; i <= 128; i += 16) {
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 64, 64);
    ctx.moveTo(i + 64, 0);
    ctx.lineTo(i, 64);
  }
  ctx.stroke();
  ctx.fillStyle = '#ff6a1f';
  ctx.fillRect(0, 0, 64, 5);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function bannerTexture(text: string, bg: string, fg = '#ffffff'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 96);
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.fillRect(0, 0, 512, 10);
  ctx.fillStyle = fg;
  ctx.font = 'bold 54px "Segoe UI", Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text.toUpperCase(), 256, 52);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export interface FurnitureVisuals {
  group: THREE.Group;
  /** Advances the flag wave clock. */
  update(dtSec: number): void;
  /** The Blender start/finish gates took over (P21): hide the fallbacks. */
  hideGates(): void;
  dispose(): void;
}

/** Pole placement shared with the obstacle bake. Cloth remains flexible. */
export function placePistePoles(
  profiles: readonly PisteProfile[],
  groundY: (x: number, z: number) => number,
) {
  const poles: Array<{ x: number; y: number; z: number; yaw: number; color: THREE.Color }> = [];
  for (const profile of profiles) {
    const layout = byId(profile.id)!;
    const color = difficultyColor(layout.difficulty);
    const frames = edgeFrames(profile);
    const offset = profile.halfWidth + 1.2;
    let nextPole = 20;
    let side = 1;
    for (const f of frames) {
      if (f.s < nextPole) continue;
      if (f.s > frames[frames.length - 1]!.s - 25) break;
      nextPole += POLE_SPACING_M;
      for (const sgn of [side, -side]) {
        if (sgn !== side && f.s % (POLE_SPACING_M * 2) > POLE_SPACING_M) continue;
        const x = f.x + f.nx * offset * sgn;
        const z = f.z + f.nz * offset * sgn;
        poles.push({ x, y: groundY(x, z) - 0.1, z, yaw: Math.atan2(f.nx, f.nz), color });
      }
      side = -side;
    }
  }
  return poles;
}

export function buildPisteFurniture(
  definition: MountainDefinition,
  profiles: readonly PisteProfile[],
  nets: readonly SafetyNet[],
  groundY: (x: number, z: number) => number,
): FurnitureVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-piste-furniture';
  const disposables: Array<{ dispose(): void }> = [];

  // --- edge poles (instanced) ---
  const poleGeo = new THREE.CylinderGeometry(0.06, 0.07, 1.9, 5);
  poleGeo.translate(0, 0.95, 0);
  const discGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.08, 12);
  discGeo.rotateX(Math.PI / 2);
  discGeo.translate(0, 1.95, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.55 });
  disposables.push(poleGeo, discGeo, poleMat);
  const poles = placePistePoles(profiles, groundY);

  // --- nets (one strip mesh per run of outside-bend samples) ---
  const tex = netTexture();
  const netMat = new THREE.MeshStandardMaterial({
    map: tex,
    transparent: true,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.8,
  });
  disposables.push(tex, netMat);
  const netParts: THREE.BufferGeometry[] = [];
  const netPosts: THREE.BufferGeometry[] = [];

  for (const net of nets) addNetStrip(net.points, groundY, netParts, netPosts);

  const poleMesh = new THREE.InstancedMesh(poleGeo, poleMat, poles.length);
  const discMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  disposables.push(discMat);
  const discMesh = new THREE.InstancedMesh(discGeo, discMat, poles.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  poles.forEach((p, i) => {
    q.setFromEuler(new THREE.Euler(0, p.yaw, 0));
    m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(1, 1, 1));
    poleMesh.setMatrixAt(i, m);
    discMesh.setMatrixAt(i, m);
    discMesh.setColorAt(i, p.color);
  });
  for (const mesh of [poleMesh, discMesh]) {
    mesh.castShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }

  // --- wind flags on every other pole: difficulty colour, waving ---
  const flagGeo = new THREE.PlaneGeometry(0.72, 0.42, 6, 1);
  flagGeo.translate(0.36 + 0.05, 1.62, 0);
  const flagMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.7,
    side: THREE.DoubleSide,
  });
  flagMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = FLAG_TIME;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        {
          // Cloth: amplitude grows away from the pole; phase from the pole
          // position so the line of flags ripples out of step.
          float along = clamp((position.x - 0.05) / 0.72, 0.0, 1.0);
          float phase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
          float w = sin(uTime * 7.0 - along * 5.0 + phase) + 0.4 * sin(uTime * 12.3 - along * 9.0 + phase * 1.7);
          transformed.z += w * 0.11 * along;
          transformed.y -= along * along * 0.05;
        }`,
      );
  };
  const flagPoles = poles.filter((_, i) => i % 2 === 0);
  const flagMesh = new THREE.InstancedMesh(flagGeo, flagMat, flagPoles.length);
  flagPoles.forEach((p, i) => {
    q.setFromEuler(new THREE.Euler(0, p.yaw + Math.PI / 2, 0));
    m.compose(new THREE.Vector3(p.x, p.y, p.z), q, new THREE.Vector3(1, 1, 1));
    flagMesh.setMatrixAt(i, m);
    flagMesh.setColorAt(i, p.color);
  });
  flagMesh.castShadow = true;
  flagMesh.computeBoundingSphere();
  group.add(flagMesh);
  disposables.push(flagGeo, flagMat);

  if (netParts.length > 0) {
    const netGeo = mergeGeometries(netParts)!;
    const net = new THREE.Mesh(netGeo, netMat);
    net.castShadow = true;
    group.add(net);
    disposables.push(netGeo);
    const postGeo = mergeGeometries(netPosts)!;
    const posts = new THREE.Mesh(postGeo, poleMat);
    group.add(posts);
    disposables.push(postGeo);
    for (const g of [...netParts, ...netPosts]) g.dispose();
  }

  // --- start banners + finish arch (procedural fallback gates) ---
  const gates = new THREE.Group();
  gates.name = 'fallback-gates';
  group.add(gates);
  for (const piste of definition.pistes) {
    const region = definition.regions.find((r) => r.id === piste.startRegionId);
    if (!region) continue;
    const profile = profiles.find((p) => p.id === piste.id)!;
    const near = profile.samples.reduce((best, p) =>
      Math.hypot(p.x - region.position.x, p.z - region.position.z) <
      Math.hypot(best.x - region.position.x, best.z - region.position.z)
        ? p
        : best,
    );
    const idx = profile.samples.indexOf(near);
    const next = profile.samples[Math.min(profile.samples.length - 1, idx + 3)]!;
    const bg = difficultyCss(piste.difficulty);
    addArch(
      gates,
      disposables,
      near,
      next,
      profile.halfWidth * 0.8,
      bannerTexture(piste.name, bg),
      groundY,
    );
  }
  const fx = VILLAGE.x;
  const fz = VILLAGE_ARCH_Z;
  addArch(
    gates,
    disposables,
    { x: fx, z: fz },
    { x: fx, z: fz - 5 },
    26,
    bannerTexture('Finish · Base Village', '#e8431a'),
    groundY,
  );

  return {
    group,
    update(dtSec: number) {
      FLAG_TIME.value += dtSec;
    },
    hideGates() {
      gates.visible = false;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      poleMesh.dispose();
      discMesh.dispose();
      flagMesh.dispose();
      group.removeFromParent();
    },
  };
}

/** Shared clock for the waving flags (advanced by the world update). */
const FLAG_TIME = { value: 0 };

function addNetStrip(
  run: ReadonlyArray<{ x: number; z: number }>,
  groundY: (x: number, z: number) => number,
  parts: THREE.BufferGeometry[],
  posts: THREE.BufferGeometry[],
): void {
  const HEIGHT = NET_HEIGHT_M;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let u = 0;
  run.forEach((p, i) => {
    if (i > 0) u += Math.hypot(p.x - run[i - 1]!.x, p.z - run[i - 1]!.z) / 2.2;
    const y = groundY(p.x, p.z);
    positions.push(p.x, y + 0.05, p.z, p.x, y + HEIGHT, p.z);
    uvs.push(u, 0, u, 1);
    if (i > 0) {
      const a = (i - 1) * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    if (i % 2 === 0) {
      const post = new THREE.CylinderGeometry(0.05, 0.05, HEIGHT + 0.2, 4);
      post.translate(p.x, y + HEIGHT / 2, p.z);
      post.deleteAttribute('uv');
      posts.push(post);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  parts.push(g);
}

function addArch(
  group: THREE.Group,
  disposables: Array<{ dispose(): void }>,
  at: { x: number; z: number },
  toward: { x: number; z: number },
  halfSpan: number,
  texture: THREE.CanvasTexture,
  groundY: (x: number, z: number) => number,
): void {
  const dx = toward.x - at.x;
  const dz = toward.z - at.z;
  const len = Math.hypot(dx, dz) || 1;
  const nx = -dz / len;
  const nz = dx / len;
  const yaw = Math.atan2(dx, dz);
  const height = 5.2;
  const postMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.6 });
  const bannerMat = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.7,
    side: THREE.DoubleSide,
  });
  // From behind, the banner would read backwards.
  mirrorSafeBackface(bannerMat);
  disposables.push(postMat, bannerMat, texture);
  let baseY = Infinity;
  for (const sgn of [-1, 1]) {
    const x = at.x + nx * halfSpan * sgn;
    const z = at.z + nz * halfSpan * sgn;
    const y = groundY(x, z);
    baseY = Math.min(baseY, y);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, height + 0.8, 8), postMat);
    post.position.set(x, y + (height + 0.8) / 2, z);
    post.castShadow = true;
    disposables.push(post.geometry);
    group.add(post);
  }
  const midY = groundY(at.x, at.z);
  const topY = Math.max(midY, baseY) + height;
  const bar = new THREE.Mesh(new THREE.BoxGeometry(halfSpan * 2, 0.35, 0.35), postMat);
  bar.position.set(at.x, topY + 1.4, at.z);
  bar.rotation.y = yaw;
  bar.castShadow = true;
  disposables.push(bar.geometry);
  group.add(bar);
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(12.8, 2.4), bannerMat);
  banner.position.set(at.x, topY, at.z);
  // Face the riders arriving from uphill.
  banner.rotation.y = yaw + Math.PI;
  banner.castShadow = true;
  disposables.push(banner.geometry);
  group.add(banner);
}
