import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MountainDefinition } from '../../simulation/mountain/MountainDefinition';
import type { TerrainBounds } from './MeshTerrain';
import type { TrimeshDesc } from '../../physics/PhysicsWorld';
import { liftClearance, scatterInstancedMesh, type TerrainScatterSource } from './placement';

/**
 * Authored resort dressing for the GLB mountain: DRESS/BLD meshes
 * re-materialized, legacy blockout cubes scaled up with snow roofs, and the
 * two deterministic instanced scatters (rock outcrops on steep shoulders,
 * low-poly pines below the treeline). All of it lands in one
 * `mountain-props` group whose disposal is graph-wide (disposeObject3D) —
 * no per-resource bookkeeping here. P11: the group also bakes into a static
 * obstacle trimesh — trees/rocks/fences/buildings became solid (user call).
 */

const ROCK_BUDGET = 220;
const PINE_BUDGET = 1100;

/** Meshes matching this never become colliders (soft/thin piste furniture). */
const NON_SOLID = /net|sign|marker|flag|banner/i;

/**
 * Bakes every solid mesh (and InstancedMesh instance) under `root` into one
 * world-space obstacle trimesh for the physics side. Returns null when
 * nothing solid was found. Sign/net/marker furniture stays non-solid — the
 * whole subtree is pruned (a net group's children must not bake either).
 */
export function bakeObstacleCollider(root: THREE.Object3D): TrimeshDesc | null {
  root.updateMatrixWorld(true);
  const positions: number[] = [];
  const indices: number[] = [];
  const vertex = new THREE.Vector3();
  const bakeGeometry = (geometry: THREE.BufferGeometry, matrix: THREE.Matrix4): void => {
    const flat = geometry.index ? geometry.toNonIndexed() : geometry;
    const pos = flat.attributes.position;
    if (!pos) return;
    const base = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      vertex.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      positions.push(vertex.x, vertex.y, vertex.z);
    }
    for (let i = 0; i < pos.count; i += 3) indices.push(base + i, base + i + 1, base + i + 2);
  };
  const instanceMatrix = new THREE.Matrix4();
  const walk = (obj: THREE.Object3D): void => {
    if (NON_SOLID.test(obj.name)) return;
    if (obj instanceof THREE.InstancedMesh) {
      for (let k = 0; k < obj.count; k++) {
        obj.getMatrixAt(k, instanceMatrix);
        bakeGeometry(
          obj.geometry,
          new THREE.Matrix4().multiplyMatrices(obj.matrixWorld, instanceMatrix),
        );
      }
      return;
    }
    if (obj instanceof THREE.Mesh && obj.geometry?.attributes.position) {
      bakeGeometry(obj.geometry, obj.matrixWorld);
    }
    for (const child of obj.children) walk(child);
  };
  for (const child of root.children) walk(child);
  if (indices.length === 0) return null;
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** Merges obstacle trimeshs (dressing + terrain props + lift towers, …). */
export function mergeObstacleColliders(
  parts: ReadonlyArray<TrimeshDesc | null | undefined>,
): TrimeshDesc | null {
  const valid = parts.filter((p): p is TrimeshDesc => !!p && p.indices.length > 0);
  if (valid.length === 0) return null;
  const totalVerts = valid.reduce((acc, p) => acc + p.positions.length, 0);
  const totalTris = valid.reduce((acc, p) => acc + p.indices.length, 0);
  const positions = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalTris);
  let vBase = 0;
  let iBase = 0;
  for (const part of valid) {
    positions.set(part.positions, vBase);
    for (let i = 0; i < part.indices.length; i++) {
      indices[iBase + i] = part.indices[i]! + vBase / 3;
    }
    vBase += part.positions.length;
    iBase += part.indices.length;
  }
  return { positions, indices };
}

export function buildTerrainProps(
  gltfScene: THREE.Group,
  definition: MountainDefinition,
  source: TerrainScatterSource & { bounds: TerrainBounds },
  heightDeltaAt: (x: number, z: number) => number,
): THREE.Group {
  const props = new THREE.Group();
  props.name = 'mountain-props';

  addGltfProps(props, gltfScene);
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  for (const prop of props.children) {
    box.setFromObject(prop).getCenter(center);
    prop.position.y += heightDeltaAt(center.x, center.z);
  }

  const rocks = scatterRocks(source);
  if (rocks) props.add(rocks);

  const pines = scatterPines(definition, source);
  if (pines) props.add(pines);

  const { fences, netting } = buildPisteFences(definition, heightDeltaAt);
  if (fences) {
    for (const child of fences.children)
      child.traverse((o) => {
        if (o instanceof THREE.Mesh) o.castShadow = true;
      });
    props.add(fences);
  }
  if (netting) props.add(netting);

  const laneNetting = buildLaneNetting(definition, heightDeltaAt);
  if (laneNetting) props.add(laneNetting);

  return props;
}

// --- GLB props: authored dressing + blockout buildings -----------------------

/** Semantic material swaps for the dressing curves (names authored in Blender). */
interface PropMaterials {
  roof: THREE.MeshStandardMaterial;
  wall: THREE.MeshStandardMaterial;
  net: THREE.MeshStandardMaterial;
  pole: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
}

function makePropMaterials(): PropMaterials {
  return {
    roof: new THREE.MeshStandardMaterial({ color: 0xf4f8fc, roughness: 0.85 }),
    wall: new THREE.MeshStandardMaterial({ color: 0x7d6450, roughness: 0.8 }),
    net: new THREE.MeshStandardMaterial({ color: 0xf2601a, roughness: 0.7 }),
    pole: new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.6 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x6e4f34, roughness: 0.85 }),
  };
}

function addGltfProps(props: THREE.Group, gltfScene: THREE.Group): void {
  const materials = makePropMaterials();
  gltfScene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (!/^(DRESS_|BLD_|Cube)/.test(object.name)) return;

    const meshMaterials = Array.isArray(object.material)
      ? (object.material as THREE.MeshStandardMaterial[])
      : [object.material as THREE.MeshStandardMaterial];
    // Multi-material meshes are authored builds; only single-material cubes
    // can carry the legacy 'BlockoutBuilding' tag.
    const named = meshMaterials.length === 1 ? meshMaterials[0]!.name : '';
    if (named === 'BlockoutBuilding') {
      addLegacyBlockout(props, object, materials);
    } else {
      addAuthoredProp(props, object, named, materials);
    }
  });
}

/**
 * Authored prop: keeps its Blender materials (cloned per mesh so disposal
 * stays graph-local), except the tagged dressing materials which swap to the
 * semantic palette — gabled roofs must not get a flat slab.
 */
function addAuthoredProp(
  props: THREE.Group,
  object: THREE.Mesh,
  materialName: string,
  materials: PropMaterials,
): void {
  const override =
    materialName === 'MAT_DRESS_net'
      ? materials.net
      : materialName === 'MAT_DRESS_pole'
        ? materials.pole
        : materialName === 'MAT_DRESS_wood'
          ? materials.wood
          : null;
  const meshMaterials = Array.isArray(object.material)
    ? (object.material as THREE.MeshStandardMaterial[])
    : [object.material as THREE.MeshStandardMaterial];
  const propMaterial =
    override ?? meshMaterials.map((m) => m.clone() as THREE.MeshStandardMaterial);

  const propGeometry = bakedWorldGeometry(object);
  const prop = new THREE.Mesh(propGeometry, propMaterial);
  prop.name = object.name;
  prop.castShadow = true;
  prop.receiveShadow = true;
  props.add(prop);
}

/**
 * Legacy blockout cube: scaled up from its base center (visual-only props;
 * the true-to-scale authored village stays untouched) and capped with a snow
 * slab over its world bbox.
 */
function addLegacyBlockout(props: THREE.Group, object: THREE.Mesh, materials: PropMaterials): void {
  const propGeometry = bakedWorldGeometry(object);
  propGeometry.computeBoundingBox();
  const authored = propGeometry.boundingBox!;
  const cx = (authored.min.x + authored.max.x) / 2;
  const cz = (authored.min.z + authored.max.z) / 2;
  const baseY = authored.min.y;
  propGeometry.translate(-cx, -baseY, -cz);
  propGeometry.scale(1.7, 1.7, 1.7);
  propGeometry.translate(cx, baseY, cz);

  const prop = new THREE.Mesh(propGeometry, materials.wall);
  prop.name = object.name;
  prop.castShadow = true;
  prop.receiveShadow = true;
  props.add(prop);

  // Snow roof over the SCALED box — the bounds moved with the scale, so the
  // box must be measured again (the authored box above is pre-scale).
  propGeometry.computeBoundingBox();
  const box = propGeometry.boundingBox!;
  const sx = box.max.x - box.min.x;
  const sz = box.max.z - box.min.z;
  if (sx > 0.5 && sz > 0.5 && sx < 80 && sz < 80) {
    const roof = new THREE.Mesh(new THREE.BoxGeometry(sx * 1.06, 0.7, sz * 1.06), materials.roof);
    roof.position.set((box.min.x + box.max.x) / 2, box.max.y + 0.2, (box.min.z + box.max.z) / 2);
    roof.name = `${object.name}-snowroof`;
    roof.castShadow = true;
    roof.receiveShadow = true;
    props.add(roof);
  }
}

function bakedWorldGeometry(object: THREE.Mesh): THREE.BufferGeometry {
  const geometry = object.geometry.clone().applyMatrix4(object.matrixWorld);
  // applyMatrix4 transforms a pre-existing bounding sphere only if one was
  // already computed — a stale sphere (local-space center) makes frustum
  // culling drop the mesh at any real distance. Recompute from baked verts.
  geometry.computeBoundingSphere();
  return geometry;
}

// --- scattered rock outcrops (steep shoulders, visual only) ------------------

/**
 * Safety fencing along the widest pistes (GoPro reference: dark-wood posts +
 * double rails hugging the groom edge) plus blue netting panels at the base
 * of the first lifts. Visual-only; merged into two meshes total.
 */
function buildPisteFences(
  definition: MountainDefinition,
  heightDeltaAt: (x: number, z: number) => number,
): { fences: THREE.Object3D | null; netting: THREE.Mesh | null } {
  const wood = new THREE.MeshStandardMaterial({ color: 0x5e4632, roughness: 1 });
  const postBox = new THREE.BoxGeometry(0.14, 1.3, 0.14);
  const railBox = new THREE.BoxGeometry(1, 0.09, 0.06);
  const matrix = new THREE.Matrix4();
  const euler = new THREE.Euler();
  const quaternion = new THREE.Quaternion();
  const scaleOne = new THREE.Vector3(1, 1, 1);
  const pos = new THREE.Vector3();

  interface Station {
    x: number;
    z: number;
    groundY: number;
    yaw: number;
  }
  const edges: Station[][] = [];
  const sorted = [...definition.pistes]
    .map((piste) => ({
      piste,
      length: piste.centerline.reduce((acc, pt, i) => {
        if (i === 0) return acc;
        const prev = piste.centerline[i - 1]!;
        return acc + Math.hypot(pt.x - prev.x, pt.z - prev.z);
      }, 0),
    }))
    .sort((a, b) => b.length - a.length)
    .slice(0, 8);

  const postGeos: THREE.BufferGeometry[] = [];
  const railGeos: THREE.BufferGeometry[] = [];

  for (const { piste } of sorted) {
    const line = piste.centerline;
    const half = piste.width / 2 + 2;
    for (const side of [1, -1] as const) {
      const stations: Station[] = [];
      let acc = 0;
      for (let i = 0; i < line.length; i++) {
        const pt = line[i]!;
        if (i > 0) {
          const prev = line[i - 1]!;
          acc += Math.hypot(pt.x - prev.x, pt.z - prev.z);
        }
        if (acc >= 40 || i === 0) {
          acc = 0;
          const next = line[Math.min(i + 1, line.length - 1)]!;
          const prevPt = line[Math.max(0, i - 1)]!;
          const yaw = Math.atan2(next.z - prevPt.z, next.x - prevPt.x);
          const nx = Math.sin(yaw) * side;
          const nz = -Math.cos(yaw) * side;
          const x = pt.x + nx * half;
          const z = pt.z + nz * half;
          stations.push({ x, z, groundY: pt.y + heightDeltaAt(x, z), yaw });
        }
      }
      // rails between consecutive stations on this edge
      for (let i = 0; i + 1 < stations.length; i++) {
        const a = stations[i]!;
        const b = stations[i + 1]!;
        const dist = Math.hypot(b.x - a.x, b.z - a.z);
        if (dist < 1 || dist > 90) continue;
        for (const railY of [0.55, 1.05]) {
          const geo = railBox.clone();
          geo.scale(dist + 0.1, 1, 1);
          const yaw = Math.atan2(b.z - a.z, b.x - a.x);
          euler.set(0, -yaw, 0);
          quaternion.setFromEuler(euler);
          matrix.compose(
            pos.set((a.x + b.x) / 2, (a.groundY + b.groundY) / 2 + railY, (a.z + b.z) / 2),
            quaternion,
            scaleOne,
          );
          geo.applyMatrix4(matrix);
          railGeos.push(geo);
        }
      }
      edges.push(stations);
    }
  }

  for (const stations of edges) {
    for (const station of stations) {
      const geo = postBox.clone();
      euler.set(0, 0, 0);
      quaternion.setFromEuler(euler);
      matrix.compose(
        pos.set(station.x, station.groundY + 0.65 + heightDeltaAt(station.x, station.z), station.z),
        quaternion,
        scaleOne,
      );
      geo.applyMatrix4(matrix);
      postGeos.push(geo);
    }
  }

  const fences = new THREE.Group();
  fences.name = 'piste-fences';
  if (postGeos.length > 0) {
    const mergedPosts = mergeGeometries(postGeos, false);
    const mergedRails = mergeGeometries(railGeos, false);
    for (const g of [...postGeos, ...railGeos]) g.dispose();
    if (mergedPosts && mergedRails) {
      const postsMesh = new THREE.Mesh(mergedPosts, wood);
      const railsMesh = new THREE.Mesh(mergedRails, wood);
      postsMesh.castShadow = true;
      railsMesh.castShadow = true;
      fences.add(postsMesh, railsMesh);
    }
  }

  // Blue netting at the base of the first lifts (GoPro reference).
  const netPanels: THREE.BufferGeometry[] = [];
  const netBox = new THREE.BoxGeometry(30, 3, 0.05);
  for (const lift of definition.lifts.slice(0, 3)) {
    if (lift.path.length < 2) continue;
    const start = lift.path[0]!;
    const next = lift.path[1]!;
    const yaw = Math.atan2(next.z - start.z, next.x - start.x);
    // Offset lateral de 10 m: o painel fica AO LADO do embarque (na lane ele
    // vira névoa azul point-blank para a câmera de chase).
    const perpX = Math.cos(yaw);
    const perpZ = -Math.sin(yaw);
    const px = start.x + perpX * 10;
    const pz = start.z + perpZ * 10;
    const geo = netBox.clone();
    euler.set(0, -yaw, 0);
    quaternion.setFromEuler(euler);
    matrix.compose(pos.set(px, start.y + 1.8, pz), quaternion, scaleOne);
    geo.applyMatrix4(matrix);
    netPanels.push(geo);
  }
  let netting: THREE.Mesh | null = null;
  if (netPanels.length > 0) {
    const merged = mergeGeometries(netPanels, false);
    for (const g of netPanels) g.dispose();
    if (merged) {
      netting = new THREE.Mesh(
        merged,
        new THREE.MeshStandardMaterial({
          color: 0x3a7bd5,
          roughness: 0.8,
          transparent: true,
          opacity: 0.55,
          side: THREE.DoubleSide,
        }),
      );
      netting.name = 'lift-netting';
    }
  }

  return { fences: postGeos.length > 0 ? fences : null, netting };
}

// --- orange safety netting hugging the transplanted lanes (r38) --------------

/** Orange net runs along one edge of a lane: [fromFrac, toFrac, sideSign]. */
const LANE_NETTING_RUNS: Record<string, readonly [number, number, number]> = {
  'dream-pinguino': [0.04, 0.18, 1],
  'dream-zorros': [0.04, 0.18, -1],
  'dream-mirador': [0.04, 0.18, -1],
  'dream-main': [0.22, 0.34, 1],
};

/**
 * Contiguous orange safety netting along a lane edge — the reference resort
 * lines its runs with it. Panels are seated via the sampled height delta so
 * they hug the groom; visual only (NON_SOLID keeps them collision-free).
 */
function buildLaneNetting(
  definition: MountainDefinition,
  heightDeltaAt: (x: number, z: number) => number,
): THREE.Group | null {
  // r40: wireframe mesh panel (grid) instead of a solid slab — reads as net
  // up close, keeps the orange ribbon in the landscape at distance.
  const panelGeo = new THREE.PlaneGeometry(8.4, 1.7, 7, 2);
  panelGeo.translate(0, 0.85, 0);
  const postGeo = new THREE.CylinderGeometry(0.05, 0.07, 1.8, 6);
  postGeo.translate(0, 0.9, 0);
  const geos: THREE.BufferGeometry[] = [];
  const postGeos: THREE.BufferGeometry[] = [];
  const euler = new THREE.Euler();
  const quaternion = new THREE.Quaternion();
  const matrix = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scaleOne = new THREE.Vector3(1, 1, 1);

  for (const piste of definition.pistes) {
    const run = LANE_NETTING_RUNS[piste.id];
    if (!run) continue;
    const [fromFrac, toFrac, sideSign] = run;
    const line = piste.centerline;
    let total = 0;
    const segLens: number[] = [];
    for (let i = 1; i < line.length; i++) {
      const len = Math.hypot(line[i]!.x - line[i - 1]!.x, line[i]!.z - line[i - 1]!.z);
      segLens.push(len);
      total += len;
    }
    const half = piste.width / 2 + 3;
    for (let target = fromFrac * total; target < toFrac * total; target += 8.5) {
      // locate the point+tangent at arc length `target`
      let acc = 0;
      let pt = line[0]!;
      let dx = 0;
      let dz = -1;
      for (let i = 0; i < segLens.length; i++) {
        if (acc + segLens[i]! >= target) {
          const a = line[i]!;
          const b = line[i + 1]!;
          const t = (target - acc) / segLens[i]!;
          pt = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
          dx = (b.x - a.x) / segLens[i]!;
          dz = (b.z - a.z) / segLens[i]!;
          break;
        }
        acc += segLens[i]!;
      }
      // sideSign +1 = left of travel; perpendicular in the XZ plane
      const nx = -dz * sideSign;
      const nz = dx * sideSign;
      const px = pt.x + nx * half;
      const pz = pt.z + nz * half;
      const geo = panelGeo.clone();
      euler.set(0, Math.atan2(dx, dz), 0);
      quaternion.setFromEuler(euler);
      matrix.compose(pos.set(px, pt.y + heightDeltaAt(px, pz), pz), quaternion, scaleOne);
      geo.applyMatrix4(matrix);
      geos.push(geo);
      // r41: a solid post at every panel joint
      const post = postGeo.clone();
      post.applyMatrix4(matrix);
      postGeos.push(post);
    }
  }

  if (geos.length === 0) {
    panelGeo.dispose();
    postGeo.dispose();
    return null;
  }
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  const postMerged = mergeGeometries(postGeos, false);
  for (const g of postGeos) g.dispose();
  if (!merged) return null;
  // r41: group = wireframe net + dark posts. The group name matches NON_SOLID
  // so neither the net nor the posts bake into the obstacle collider.
  const group = new THREE.Group();
  group.name = 'lane-netting';
  const net = new THREE.Mesh(
    merged,
    new THREE.MeshStandardMaterial({
      color: 0xf06422,
      roughness: 0.75,
      wireframe: true,
      side: THREE.DoubleSide,
    }),
  );
  net.name = 'lane-netting-mesh';
  group.add(net);
  if (postMerged) {
    const posts = new THREE.Mesh(
      postMerged,
      new THREE.MeshStandardMaterial({
        color: 0x4a3a2c,
        roughness: 0.9,
      }),
    );
    posts.name = 'lane-netting-posts';
    group.add(posts);
  }
  return group;
}

// --- scattered rock outcrops (steep shoulders, visual only) ------------------

function scatterRocks(
  source: TerrainScatterSource & { bounds: TerrainBounds },
): THREE.InstancedMesh | null {
  const rockGeometry = new THREE.IcosahedronGeometry(1, 0);
  // P12.3: cool neutral gray (target look) instead of warm brown — reads as
  // cold alpine rock next to the blue-shadowed snow, not as dirt specks.
  const rockMaterial = new THREE.MeshStandardMaterial({
    color: 0x676c76,
    roughness: 0.92,
    flatShading: true,
  });
  const rocks = new THREE.InstancedMesh(rockGeometry, rockMaterial, ROCK_BUDGET);
  rocks.name = 'rock-outcrops';
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  rocks.frustumCulled = false;

  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const { bounds, samples } = source;
  const placed = scatterInstancedMesh(rocks, source, {
    cell: 16,
    chance: 0.08,
    accept(vertex) {
      // Steep-ish but not cliff: poking through snow, not floating walls.
      if (vertex.ny > 0.74 || vertex.ny < 0.38) return false;
      if (vertex.y > bounds.maxY - 120 || vertex.y < bounds.minY + 60) return false;
      const sample = samples.nearest(vertex.x, vertex.z);
      return !(sample && sample.distance < sample.halfWidth + 10);
    },
    place(vertex, rnd, r2, matrix) {
      const s = 1.4 + r2 * 3.2;
      euler.set((r2 - 0.5) * 0.8, rnd * Math.PI * 2, (((rnd * 7.3) % 1) - 0.5) * 0.8);
      quaternion.setFromEuler(euler);
      scale.set(s * 1.1, s * 0.7, s);
      pos.set(vertex.x, vertex.y - s * 0.3, vertex.z);
      matrix.compose(pos, quaternion, scale);
    },
  });

  // P12.3: discrete per-instance tint variation so the field doesn't read as
  // one flat gray; a few instances catch a snow-dust lightening.
  if (placed > 0) {
    const tint = new THREE.Color();
    for (let i = 0; i < placed; i++) {
      const h = Math.sin(i * 12.9898) * 43758.5453;
      const rnd = h - Math.floor(h);
      tint.setRGB(0.82 + rnd * 0.3, 0.84 + rnd * 0.28, 0.88 + rnd * 0.24);
      rocks.setColorAt(i, tint);
    }
    if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
    return rocks;
  }
  rockGeometry.dispose();
  rockMaterial.dispose();
  return null;
}

// --- instanced low-poly pines below the treeline ------------------------------

function scatterPines(
  definition: MountainDefinition,
  source: TerrainScatterSource & { bounds: TerrainBounds },
): THREE.InstancedMesh | null {
  const pineGeometry = makePineGeometry();
  if (!pineGeometry) return null;
  const pineMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0,
    flatShading: true,
  });
  const pines = new THREE.InstancedMesh(pineGeometry, pineMaterial, PINE_BUDGET);
  pines.name = 'pine-forest';
  pines.castShadow = true;
  pines.receiveShadow = true;
  pines.frustumCulled = false;

  const quaternion = new THREE.Quaternion();
  const euler = new THREE.Euler();
  const scale = new THREE.Vector3();
  const pos = new THREE.Vector3();
  const { bounds, samples } = source;
  // Off-piste, gentle slopes, below the treeline, clear of pistes and lifts.
  const treelineY = bounds.minY + (bounds.maxY - bounds.minY) * 0.66;
  const valleyY = bounds.minY + (bounds.maxY - bounds.minY) * 0.04;
  const distToLifts = liftClearance(definition);
  const placed = scatterInstancedMesh(pines, source, {
    cell: 20,
    chance: 0.3,
    accept(vertex) {
      if (vertex.groomW >= 0.1) return false; // off-piste only
      if (vertex.ny < 0.72) return false; // gentle slopes only
      if (vertex.y > treelineY || vertex.y < valleyY) return false;
      const sample = samples.nearest(vertex.x, vertex.z);
      if (sample && sample.distance < sample.halfWidth + 8) return false;
      return distToLifts(vertex.x, vertex.z) >= 14;
    },
    place(vertex, rnd, r2, matrix) {
      const s = 0.9 + r2 * 0.8;
      euler.set(0, rnd * Math.PI * 2, 0);
      quaternion.setFromEuler(euler);
      scale.set(s * (0.9 + r2 * 0.25), s, s * (0.9 + r2 * 0.25));
      pos.set(vertex.x, vertex.y - 0.12, vertex.z);
      matrix.compose(pos, quaternion, scale);
    },
  });

  if (placed > 0) return pines;
  pineGeometry.dispose();
  pineMaterial.dispose();
  return null;
}

/** Trunk + 3 stacked cones (~60 tris), vertex-painted; world height ~3.6 m. */
function makePineGeometry(): THREE.BufferGeometry | null {
  const paint = (geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry => {
    const c = new THREE.Color(hex);
    const n = geo.getAttribute('position').count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      arr[i * 3] = c.r;
      arr[i * 3 + 1] = c.g;
      arr[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    return geo;
  };
  const parts = [
    paint(new THREE.CylinderGeometry(0.1, 0.16, 0.9, 5).translate(0, 0.45, 0), 0x6b4a30),
    paint(new THREE.ConeGeometry(1.15, 1.6, 6).translate(0, 1.45, 0), 0x2e6638),
    paint(new THREE.ConeGeometry(0.85, 1.4, 6).translate(0, 2.35, 0), 0x357040),
    paint(new THREE.ConeGeometry(0.55, 1.2, 6).translate(0, 3.15, 0), 0x3d7a48),
  ];
  const merged = mergeGeometries(parts);
  for (const part of parts) part.dispose();
  return merged;
}
