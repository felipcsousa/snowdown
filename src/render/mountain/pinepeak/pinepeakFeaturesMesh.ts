import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { JibDefinition } from '../../../simulation/mountain/MountainDefinition';
import {
  jibMesh,
  kickerMesh,
  rampProfile,
  type Kicker,
  type Token,
} from '../../../simulation/mountain/pinepeak/pinepeakFeatures';

/**
 * Kicker + token visuals. Kickers: packed-snow ramps (same mesh as their
 * collider) with a blue lip line and orange side wands. Tokens: spinning
 * ice-blue snowflakes (gold over kickers) hidden once collected.
 */

/** Terrain-park jib boxes: slick light top with an orange nose strip, orange
 *  sides — the same solids the physics collides with (jibMesh). */
export function buildJibs(
  jibs: readonly JibDefinition[],
  heightAt: (x: number, z: number) => number,
): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'pinepeak-jibs';
  const tops: THREE.BufferGeometry[] = [];
  const bodies: THREE.BufferGeometry[] = [];
  for (const j of jibs) {
    const mesh = jibMesh(j, heightAt);
    for (const [list, idx] of [
      [tops, mesh.top],
      [bodies, mesh.body],
    ] as const) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
      g.setIndex([...idx]);
      const flat = g.toNonIndexed();
      g.dispose();
      flat.computeVertexNormals();
      list.push(flat);
    }
  }
  const topGeo = tops.length ? mergeGeometries(tops) : null;
  const bodyGeo = bodies.length ? mergeGeometries(bodies) : null;
  for (const g of [...tops, ...bodies]) g.dispose();
  const topMat = new THREE.MeshStandardMaterial({
    color: 0xe9eef4,
    roughness: 0.25,
    metalness: 0.1,
    side: THREE.DoubleSide,
  });
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xf06a1f,
    roughness: 0.55,
    side: THREE.DoubleSide,
  });
  for (const [geo, mat] of [
    [topGeo, topMat],
    [bodyGeo, bodyMat],
  ] as const) {
    if (!geo) continue;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  return {
    group,
    dispose() {
      topGeo?.dispose();
      bodyGeo?.dispose();
      topMat.dispose();
      bodyMat.dispose();
      group.removeFromParent();
    },
  };
}

export function buildKickers(
  kickers: readonly Kicker[],
  heightAt: (x: number, z: number) => number,
): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'pinepeak-kickers';
  const snowParts: THREE.BufferGeometry[] = [];
  const lipParts: THREE.BufferGeometry[] = [];
  const wandParts: THREE.BufferGeometry[] = [];
  for (const k of kickers) {
    const mesh = kickerMesh(k, heightAt);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
    g.setIndex(mesh.indices);
    const flat = g.toNonIndexed();
    g.dispose();
    flat.computeVertexNormals();
    snowParts.push(flat);

    const yaw = Math.atan2(k.dirX, k.dirZ);
    const lip = new THREE.BoxGeometry(k.width, 0.08, 0.35);
    lip.rotateY(yaw);
    lip.translate(k.lip.x, k.lip.y + 0.03, k.lip.z);
    lipParts.push(lip);
    const nx = -k.dirZ;
    const nz = k.dirX;
    // Blue dye lines along both ramp edges: the kicker reads from uphill.
    for (const side of [-1, 1]) {
      for (let r = 0; r < 8; r++) {
        const t0 = (r / 8) * k.length;
        const t1 = ((r + 1) / 8) * k.length;
        const tm = (t0 + t1) / 2;
        const x = k.origin.x + k.dirX * tm + nx * side * (k.width / 2 - 0.35);
        const z = k.origin.z + k.dirZ * tm + nz * side * (k.width / 2 - 0.35);
        const y0 = heightAt(x, z) + rampProfile(t0 / k.length, k.height);
        const y1 = heightAt(x, z) + rampProfile(t1 / k.length, k.height);
        const seg = new THREE.BoxGeometry(0.28, 0.05, Math.hypot(t1 - t0, y1 - y0) + 0.05);
        seg.rotateX(-Math.atan2(y1 - y0, t1 - t0));
        seg.rotateY(yaw);
        seg.translate(x, (y0 + y1) / 2 + 0.04, z);
        lipParts.push(seg);
      }
    }
    for (const side of [-1, 1]) {
      for (const t of [0.35, 1]) {
        const x = k.origin.x + k.dirX * k.length * t + nx * side * (k.width / 2 + 0.5);
        const z = k.origin.z + k.dirZ * k.length * t + nz * side * (k.width / 2 + 0.5);
        const wand = new THREE.CylinderGeometry(0.05, 0.05, 1.6, 5);
        wand.translate(x, heightAt(x, z) + 0.8, z);
        wandParts.push(wand);
      }
    }
  }
  const snowMat = new THREE.MeshStandardMaterial({
    color: 0xf6f9fd,
    roughness: 0.7,
    flatShading: true,
  });
  const lipMat = new THREE.MeshStandardMaterial({
    color: 0x2f7dff,
    roughness: 0.5,
    emissive: 0x0b2a66,
    emissiveIntensity: 0.4,
  });
  const wandMat = new THREE.MeshStandardMaterial({ color: 0xff6a1a, roughness: 0.5 });
  const disposables: Array<{ dispose(): void }> = [snowMat, lipMat, wandMat];
  for (const [parts, mat, shadow] of [
    [snowParts, snowMat, true],
    [lipParts, lipMat, false],
    [wandParts, wandMat, true],
  ] as const) {
    if (parts.length === 0) continue;
    const merged = mergeGeometries(parts as THREE.BufferGeometry[])!;
    for (const p of parts) p.dispose();
    const m = new THREE.Mesh(merged, mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    group.add(m);
    disposables.push(merged);
  }
  return {
    group,
    dispose() {
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}

/** Six-armed low-poly snowflake (arms + tips), ~1.2 m across. */
function snowflakeGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const arm = new THREE.BoxGeometry(0.12, 0.62, 0.1);
    arm.translate(0, 0.31, 0);
    arm.rotateZ(a);
    parts.push(arm);
    for (const s of [-1, 1]) {
      const twig = new THREE.BoxGeometry(0.08, 0.22, 0.08);
      twig.translate(0, 0.11, 0);
      twig.rotateZ(s * 0.8);
      twig.translate(0, 0.38, 0);
      twig.rotateZ(a);
      parts.push(twig);
    }
  }
  const hub = new THREE.OctahedronGeometry(0.17, 0);
  parts.push(hub);
  const merged = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
  for (const p of parts) p.dispose();
  merged.computeVertexNormals();
  return merged;
}

export function buildTokens(tokens: readonly Token[]): {
  group: THREE.Group;
  update(): void;
  setCollected(ids: ReadonlySet<number>): void;
  dispose(): void;
} {
  const group = new THREE.Group();
  group.name = 'pinepeak-tokens';
  const geometry = snowflakeGeometry();
  const ice = new THREE.MeshStandardMaterial({
    color: 0x9fe2ff,
    emissive: 0x3fb8ff,
    emissiveIntensity: 0.9,
    roughness: 0.25,
    metalness: 0.1,
  });
  const gold = new THREE.MeshStandardMaterial({
    color: 0xffd35a,
    emissive: 0xffa31a,
    emissiveIntensity: 0.9,
    roughness: 0.3,
    metalness: 0.3,
  });
  const ground = tokens.filter((t) => !t.air);
  const air = tokens.filter((t) => t.air);
  const meshes: Array<{ mesh: THREE.InstancedMesh; list: readonly Token[] }> = [];
  for (const [list, mat] of [
    [ground, ice],
    [air, gold],
  ] as const) {
    const mesh = new THREE.InstancedMesh(geometry, mat, Math.max(1, list.length));
    mesh.count = list.length;
    mesh.frustumCulled = false;
    group.add(mesh);
    meshes.push({ mesh, list });
  }
  let collected: ReadonlySet<number> = new Set();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  const one = new THREE.Vector3(1, 1, 1);
  const zero = new THREE.Vector3(0, 0, 0);
  const big = new THREE.Vector3(1.4, 1.4, 1.4);
  const update = (): void => {
    const t = performance.now() / 1000;
    for (const { mesh, list } of meshes) {
      list.forEach((token, i) => {
        const hidden = collected.has(token.id);
        e.set(0, t * 2.2 + token.id, 0);
        q.setFromEuler(e);
        p.set(
          token.position.x,
          token.position.y + Math.sin(t * 2 + token.id) * 0.15,
          token.position.z,
        );
        m.compose(p, q, hidden ? zero : token.air ? big : one);
        mesh.setMatrixAt(i, m);
      });
      mesh.instanceMatrix.needsUpdate = true;
    }
  };
  update();
  return {
    group,
    update,
    setCollected(ids) {
      collected = ids;
    },
    dispose() {
      geometry.dispose();
      ice.dispose();
      gold.dispose();
      for (const { mesh } of meshes) mesh.dispose();
      group.removeFromParent();
    },
  };
}
