import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { JibDefinition } from '../../../simulation/mountain/MountainDefinition';
import { hash01 } from '../../../simulation/mountain/pinepeak/noise';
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
 * Piled-snow shoulders.
 *
 * `kickerMesh` ends in a skirt that drops to a flat 0.25 m under the top edge,
 * which is what makes the jump read as a white box from the side. This carries
 * that same skirt edge outward and down in two bands, the second one landing on
 * the terrain, and roughens the run with a deterministic per-station wobble so
 * it reads as snow someone piled rather than a wall. It lives entirely OUTSIDE
 * the collider, so `kickerMesh` — and the collision profile — is untouched.
 *
 * The shoulder vertices of `kickerMesh` are appended after the surface rows, in
 * quads of four: [g0, g1] on the −X side then [g0, g1] on the +X side, one quad
 * per row gap. Pairing them by twos is enough to find the free edge.
 */
function snowDrift(
  k: Kicker,
  mesh: { positions: number[]; indices: number[]; surfaceCount: number },
  heightAt: (x: number, z: number) => number,
  out: THREE.BufferGeometry[],
): void {
  const pos = mesh.positions;
  // Shoulder vertices are everything the surface indices never touch. Counting
  // distinct surface indices is exact; surfaceCount/3 is a TRIANGLE count and
  // is not the vertex count (the grid shares vertices between triangles).
  const used = new Set<number>();
  for (let i = 0; i < mesh.surfaceCount; i++) used.add(mesh.indices[i]!);
  const first = used.size;
  const count = pos.length / 3 - first;
  if (count < 4) return;
  const nx = -k.dirZ;
  const nz = k.dirX;
  // two bands: a chamfer at roughly 50°, then a toe that meets the snow
  const bands = [
    { run: 0.45, drop: 0.55 },
    { run: 1.9, drop: 0 },
  ];
  const driftTop = new THREE.Color(0xb6c9e6);
  const driftToe = new THREE.Color(0x8ba6cb);
  const posOut: number[] = [];
  const idx: number[] = [];
  const col: number[] = [];
  const v = (i: number): [number, number, number] => [pos[i * 3]!, pos[i * 3 + 1]!, pos[i * 3 + 2]!];
  for (let q = 0; q * 4 + 3 < count; q++) {
    const a = first + q * 4;
    const b = a + 1;
    const [ax, ay, az] = v(a);
    const [bx, by, bz] = v(b);
    // which side of the lane this edge sits on, from its own offset
    const side = Math.sign((ax - k.origin.x) * nx + (az - k.origin.z) * nz) || 1;
    const t = travel(k, ax, az);
    // deterministic wobble: the drift is not a prism, and never Math.random()
    const wob = 0.75 + 0.5 * hash01(Math.round(t * 4), side > 0 ? 1 : 2, 41);
    let prevA = a;
    let prevB = b;
    for (const band of bands) {
      const run = band.run * wob;
      const put = (px: number, py: number, pz: number, u: number): number => {
        const c = new THREE.Color().lerpColors(driftTop, driftToe, u);
        posOut.push(px, py, pz);
        col.push(c.r, c.g, c.b);
        return posOut.length / 3 - 1;
      };
      const ax2 = ax + nx * side * run;
      const az2 = az + nz * side * run;
      const bx2 = bx + nx * side * run;
      const bz2 = bz + nz * side * run;
      // the toe sits on the snow, the chamfer hangs off the skirt edge
      const ay2 = band.drop ? ay - band.drop : heightAt(ax2, az2) - 0.05;
      const by2 = band.drop ? by - band.drop : heightAt(bx2, bz2) - 0.05;
      const a2 = put(ax2, ay2, az2, 0.4);
      const b2 = put(bx2, by2, bz2, 0.4);
      if (side < 0) idx.push(prevA, a2, prevB, prevB, a2, b2);
      else idx.push(prevB, b2, prevA, a2, b2, prevA);
      prevA = a2;
      prevB = b2;
      if (band.drop) {
        // darken the last metre of the chamfer so the side reads as a face
        const a3 = put(ax2 + nx * side * 0.3, ay2 - 0.45, az2 + nz * side * 0.3, 0.72);
        const b3 = put(bx2 + nx * side * 0.3, by2 - 0.45, bz2 + nz * side * 0.3, 0.72);
        if (side < 0) idx.push(a2, a3, b2, b2, a3, b3);
        else idx.push(b2, b3, a2, a3, b3, a2);
        prevA = a3;
        prevB = b3;
      }
    }
  }
  if (idx.length === 0) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(posOut, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  out.push(flat);
}

/**
 * Park jumps, readable from the approach at speed: the shaped snow solid
 * (same mesh as the collider, `kickerMesh`), piled-snow shoulders carried out
 * and down so the jump reads as shaped snow and not a box, a top that fades
 * along the travel so the ramp's pitch is legible, a high-contrast band on the
 * lip only, a thin orange knuckle line, dashed bars at the sweet spot and
 * chevrons down the approach.
 *
 * The collision profile is `kickerMesh` and is not touched: everything here is
 * either its own vertex colours or geometry OUTSIDE the collider's skirt edge.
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
  // shoulders are a full step cooler still, which is what separates the
  // silhouette from the piste behind it.
  const topLip = new THREE.Color(0xffffff);
  const top = new THREE.Color(0xeef4fc);
  const topTail = new THREE.Color(0xdde8f7);
  const shade = new THREE.Color(0xb4c8e5);
  const shadeDeep = new THREE.Color(0x97aed2);
  for (const k of kickers) {
    const mesh = kickerMesh(k, heightAt);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(mesh.positions, 3));
    g.setIndex(mesh.indices);
    const flat = g.toNonIndexed();
    g.dispose();
    flat.computeVertexNormals();
    // Top surface first (surfaceCount indices), then the shoulders.
    const position = flat.getAttribute('position');
    const colors = new Float32Array(position.count * 3);
    const run = k.length + k.deckLength + k.landingLength;
    for (let i = 0; i < position.count; i++) {
      const t = travel(k, position.getX(i), position.getZ(i));
      const u = THREE.MathUtils.clamp(t / Math.max(1, run), 0, 1);
      // a soft lift right at the lip, then a steady fade down the landing
      const lip = Math.exp(-((t - k.length) ** 2) / 2.2);
      const c =
        i < mesh.surfaceCount
          ? new THREE.Color().lerpColors(top, topTail, u).lerp(topLip, 0.65 * lip)
          : new THREE.Color().lerpColors(shade, shadeDeep, u);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    flat.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    snowParts.push(flat);
    snowDrift(k, mesh, heightAt, snowParts);

    const half = k.width / 2;
    const knuckle = k.length + k.deckLength;
    // Lip: one high-contrast band on the edge itself, 25 cm. Nothing else is
    // painted on the table — the old deck-side lines read as a seam splitting
    // the jump in two.
    dye(k, heightAt, k.length - 0.3, k.length - 0.05, -half + 0.15, half - 0.15, blue);
    for (const side of [-1, 1]) {
      const c = side * (half - 0.45);
      dye(k, heightAt, 0.3, k.length - 0.5, c - 0.1, c + 0.1, blue);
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
