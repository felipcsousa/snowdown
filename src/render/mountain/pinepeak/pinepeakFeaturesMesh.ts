import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { JibDefinition } from '../../../simulation/mountain/MountainDefinition';
import {
  jibMesh,
  jumpProfile,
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

/** Terrain-park jib boxes: slick light top framed by dark steel coping,
 *  body in the park colours (box orange, down box blue) with a white band —
 *  the same solids the physics collides with (jibMesh). */
export function buildJibs(
  jibs: readonly JibDefinition[],
  heightAt: (x: number, z: number) => number,
): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'pinepeak-jibs';
  const tops: THREE.BufferGeometry[] = [];
  const bodies: Record<'box' | 'down', THREE.BufferGeometry[]> = { box: [], down: [] };
  const coping: THREE.BufferGeometry[] = [];
  const bands: THREE.BufferGeometry[] = [];
  for (const j of jibs) {
    const mesh = jibMesh(j, heightAt);
    for (const [list, idx] of [
      [tops, mesh.top],
      [bodies[j.kind === 'down' ? 'down' : 'box'], mesh.body],
    ] as const) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
      g.setIndex([...idx]);
      const flat = g.toNonIndexed();
      g.dispose();
      flat.computeVertexNormals();
      list.push(flat);
    }
    // Coping along both top edges + a white band down each side.
    const dx = j.b.x - j.a.x;
    const dy = j.b.y - j.a.y;
    const dz = j.b.z - j.a.z;
    const len = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.atan2(dy, len);
    for (const side of [-1, 1]) {
      const ox = (-dz / len) * side * j.halfWidth;
      const oz = (dx / len) * side * j.halfWidth;
      const edge = new THREE.BoxGeometry(0.09, 0.07, Math.hypot(len, dy));
      edge.rotateX(pitch);
      edge.rotateY(yaw);
      edge.translate(
        (j.a.x + j.b.x) / 2 + ox,
        (j.a.y + j.b.y) / 2 + 0.01,
        (j.a.z + j.b.z) / 2 + oz,
      );
      coping.push(edge);
      const band = new THREE.BoxGeometry(0.03, 0.12, Math.hypot(len, dy) * 0.96);
      band.rotateX(pitch);
      band.rotateY(yaw);
      band.translate(
        (j.a.x + j.b.x) / 2 + ox * 1.03,
        (j.a.y + j.b.y) / 2 - 0.28,
        (j.a.z + j.b.z) / 2 + oz * 1.03,
      );
      bands.push(band);
    }
  }
  const mats = {
    top: new THREE.MeshStandardMaterial({
      color: 0xe9eef4,
      roughness: 0.22,
      metalness: 0.1,
      side: THREE.DoubleSide,
    }),
    box: new THREE.MeshStandardMaterial({
      color: 0xf06a1f,
      roughness: 0.55,
      side: THREE.DoubleSide,
    }),
    down: new THREE.MeshStandardMaterial({
      color: 0x1f6fe0,
      roughness: 0.55,
      side: THREE.DoubleSide,
    }),
    coping: new THREE.MeshStandardMaterial({ color: 0x2a2e35, roughness: 0.35, metalness: 0.6 }),
    band: new THREE.MeshStandardMaterial({ color: 0xf6f7f9, roughness: 0.5 }),
  };
  const disposables: Array<{ dispose(): void }> = Object.values(mats);
  for (const [parts, mat] of [
    [tops, mats.top],
    [bodies.box, mats.box],
    [bodies.down, mats.down],
    [coping, mats.coping],
    [bands, mats.band],
  ] as const) {
    if (parts.length === 0) continue;
    const geo = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)))!;
    for (const p of parts) p.dispose();
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    disposables.push(geo);
  }
  return {
    group,
    dispose() {
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}

/** Height of the jump's surface above the snow at `along` from the foot. */
function surfaceAbove(k: Kicker, along: number): number {
  return along <= k.length
    ? rampProfile(along / k.length, k.height)
    : jumpProfile(k, along - k.length);
}

/**
 * A patch of dye sprayed on the jump/snow surface: a small grid that
 * follows the surface (along × across, metres in the kicker frame).
 */
function dye(
  k: Kicker,
  heightAt: (x: number, z: number) => number,
  a0: number,
  a1: number,
  c0: number,
  c1: number,
  out: THREE.BufferGeometry[],
): void {
  const nx = -k.dirZ;
  const nz = k.dirX;
  const rows = Math.max(1, Math.ceil((a1 - a0) / 0.8));
  const cols = Math.max(1, Math.ceil((c1 - c0) / 1.2));
  const pos: number[] = [];
  const idx: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const along = a0 + ((a1 - a0) * r) / rows;
    for (let c = 0; c <= cols; c++) {
      const across = c0 + ((c1 - c0) * c) / cols;
      const x = k.origin.x + k.dirX * along + nx * across;
      const z = k.origin.z + k.dirZ * along + nz * across;
      pos.push(x, heightAt(x, z) + surfaceAbove(k, along) + 0.04, z);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * (cols + 1) + c;
      idx.push(i, i + 1, i + cols + 1, i + 1, i + cols + 2, i + cols + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  out.push(flat);
}

/** Distance along the jump's own axis, from its foot. */
function travel(k: Kicker, x: number, z: number): number {
  return (x - k.origin.x) * k.dirX + (z - k.origin.z) * k.dirZ;
}

/**
 * Park jumps, readable from the approach at speed: the shaped snow solid
 * (same mesh as the collider, `kickerMesh`), piled-snow shoulders carried out
 * and down so the jump reads as shaped snow and not a box, a top that fades
 * along the travel so the ramp's pitch is legible, a high-contrast band on the
 * lip only, a thin orange knuckle line, dashed bars at the sweet spot and
 * chevrons down the approach.
 *
 * The collision profile is `kickerMesh` and its ridable top is unchanged since
 * 358541c: the banks are that same mesh's own sides (what you see is what you
 * hit), seated on the piste — everything here is vertex colours on it.
 */
export function buildKickers(
  kickers: readonly Kicker[],
  heightAt: (x: number, z: number) => number,
): { group: THREE.Group; dispose(): void } {
  const group = new THREE.Group();
  group.name = 'pinepeak-kickers';
  const snowParts: THREE.BufferGeometry[] = [];
  const blue: THREE.BufferGeometry[] = [];
  const orange: THREE.BufferGeometry[] = [];
  // Top: bright at the lip, cooling down the landing so the pitch reads. The
  // banks run a step cooler still — a light blue-white, never the saturated
  // blue of 08b — with the toe darkest, which is what separates the
  // silhouette from the piste behind it.
  const topLip = new THREE.Color(0xffffff);
  const top = new THREE.Color(0xeef4fc);
  const topTail = new THREE.Color(0xdde8f7);
  const sideCrest = new THREE.Color(0xd4e0ef);
  const sideToe = new THREE.Color(0xc4d3e9);
  for (const k of kickers) {
    const knuckle = k.length + k.deckLength;
    const mesh = kickerMesh(k, heightAt);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
    g.setIndex(mesh.indices);
    const flat = g.toNonIndexed();
    g.dispose();
    flat.computeVertexNormals();
    // Top surface first (surfaceCount indices), then the chamfer, then the toe.
    const position = flat.getAttribute('position');
    const colors = new Float32Array(position.count * 3);
    const run = k.length + k.deckLength + k.landingLength;
    const toeStart = position.count - mesh.toeCount;
    for (let i = 0; i < position.count; i++) {
      const t = travel(k, position.getX(i), position.getZ(i));
      const u = THREE.MathUtils.clamp(t / Math.max(1, run), 0, 1);
      // a soft lift right at the lip, then a steady fade down the landing
      const lip = Math.exp(-((t - k.length) ** 2) / 2.2);
      let c: THREE.Color;
      if (i < mesh.surfaceCount) {
        c = new THREE.Color().lerpColors(top, topTail, u).lerp(topLip, 0.65 * lip);
        // fake AO: the knuckle and the foot of the landing are the two creases
        // the eye reads as the jump's curve, so they get their own darkening
        c.multiplyScalar(1 - 0.26 * Math.exp(-((t - knuckle) ** 2) / 1.4));
        c.multiplyScalar(
          1 - 0.18 * Math.exp(-((t - (k.length + k.deckLength + k.landingLength)) ** 2) / 3.0),
        );
      } else if (i < toeStart) {
        // the chamfer: a clear step darker than the top, which is what makes
        // the side read as a face and not as more top
        c = new THREE.Color().lerpColors(sideCrest, sideToe, u);
      } else {
        // the toe, easing into the piste
        c = new THREE.Color(sideToe);
      }
      colors.set([c.r, c.g, c.b], i * 3);
    }
    flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    snowParts.push(flat);

    const half = k.width / 2;
    // Lip: one high-contrast band on the edge itself, 25 cm. The old deck-side
    // line that cut the table in half is gone, but the EDGE filetes stay —
    // they are what tells you where the table ends and the landing begins.
    dye(k, heightAt, k.length - 0.3, k.length - 0.05, -half + 0.15, half - 0.15, blue);
    for (const side of [-1, 1]) {
      const c = side * (half - 0.45);
      dye(k, heightAt, 0.3, k.length - 0.5, c - 0.1, c + 0.1, blue);
      // thin filete down the edge of the table and the landing
      dye(k, heightAt, k.length + 0.7, knuckle - 0.3, c - 0.08, c + 0.08, blue);
      dye(k, heightAt, knuckle + 0.5, knuckle + 3.0, c - 0.08, c + 0.08, blue);
    }
    // Knuckle (orange): the edge you must clear, a thin line.
    dye(k, heightAt, knuckle - 0.12, knuckle + 0.12, -half, half, orange);
    // Sweet spot: dashed bars at both ends + dots down its sides.
    for (const along of [k.sweetFromM, k.sweetToM]) {
      for (let c = -half; c < half - 0.5; c += 1.7) {
        dye(k, heightAt, k.length + along - 0.2, k.length + along + 0.2, c, c + 1, blue);
      }
    }
    for (let along = k.sweetFromM + 3; along < k.sweetToM - 1; along += 3) {
      for (const side of [-1, 1]) {
        const c = side * (half * 1.05);
        dye(
          k,
          heightAt,
          k.length + along - 0.25,
          k.length + along + 0.25,
          c - 0.25,
          c + 0.25,
          blue,
        );
      }
    }
    // Approach chevrons pointing down the lane.
    for (const along of [-10, -22]) {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          const a = along - i * 0.45;
          const c = side * (0.3 + i * 0.45);
          dye(k, heightAt, a - 0.2, a + 0.2, c - 0.25, c + 0.25, blue);
        }
      }
    }
  }
  const snowMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    flatShading: true,
    // FrontSide, and honest: the bank winding is mirrored per side and proven
    // triangle-by-triangle in pinepeakKickerSides.test.ts (normals ny > 0,
    // pointing away from the axis) — the 08b DoubleSide covered a winding bug
    // and let the below-snow skirt read as a blue trench.
  });
  const blueMat = new THREE.MeshStandardMaterial({
    color: 0x2f7dff,
    roughness: 0.6,
    emissive: 0x0b2a66,
    emissiveIntensity: 0.35,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const orangeMat = new THREE.MeshStandardMaterial({
    color: 0xff6a1a,
    roughness: 0.6,
    emissive: 0x551d00,
    emissiveIntensity: 0.3,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const disposables: Array<{ dispose(): void }> = [snowMat, blueMat, orangeMat];
  for (const [parts, mat, shadow] of [
    [snowParts, snowMat, true],
    [blue, blueMat, false],
    [orange, orangeMat, false],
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
