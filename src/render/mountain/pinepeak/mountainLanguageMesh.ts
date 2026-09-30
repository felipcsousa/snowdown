import * as THREE from 'three';
import { bakeTemplate } from './pinepeakLibrary';
import type { LodPair, ParkLibrary, PropTemplate } from './parkLibrary';
import type { PropKind, PropPlacement } from './mountainLanguage';
import { FaceMaterial, faceKey } from './languageFaces';

/**
 * Instantiates the mountain-language plan (mountainLanguage.ts) with the
 * Blender park library. Static one-offs (signs, gates, arches, barriers,
 * huts) are baked into one mesh per material per kind; the numerous props
 * (rope lines, flags, trail markers, snowbanks) are instanced with a near /
 * far LOD swap by camera distance. Faces are canvas panels (one material per
 * distinct content; start boards re-paint when the PB changes).
 */

/** LOD bands for the instanced props (m). */
const LOD_NEAR_M = 150;
const LOD_CULL_M = 1100;
/** Re-partition cadence (s): cheap, the camera moves ~20 m in that time. */
const LOD_EVERY_SEC = 0.3;

export interface MountainLanguageVisuals {
  group: THREE.Group;
  update(camera: THREE.Camera, dtSec: number): void;
  /** Re-paints the start boards' "your record" line. */
  setRecords(best: (pisteId: string) => number | null): void;
  dispose(): void;
}

const STATIC_KINDS: ReadonlyArray<[PropKind, keyof ParkLibrary]> = [
  ['sign', 'sign'],
  ['startBoard', 'startBoard'],
  ['startGate', 'startGate'],
  ['finishArch', 'finishArch'],
  ['barrier', 'barrier'],
  ['timingHut', 'timingHut'],
];

function placementMatrix(p: PropPlacement, y: number, out = new THREE.Matrix4()): THREE.Matrix4 {
  const s = p.scale ?? 1;
  return out.compose(
    new THREE.Vector3(p.x, y + (p.lift ?? 0), p.z),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw),
    new THREE.Vector3(s, s, s),
  );
}

/** Ground span of one rope-line segment: the FENCE template's poles sit at
 *  local x = ±2 (tools/blender/build_park_library.py, fence()). */
export const FENCE_SPAN_M = 4;

/**
 * Placement for a rope-line segment: the plain yaw placement, then a vertical
 * shear (y' = y + x·Δh/span) that rides the ground measured at the two end
 * poles. Pitching the segment would tip its poles over; the shear tilts only
 * the tape, so the poles stay plumb and both bases sit on the snow instead of
 * staircasing one end buried and the other in the air.
 */
export function fenceMatrix(
  p: PropPlacement,
  groundY: (x: number, z: number) => number,
  out = new THREE.Matrix4(),
): THREE.Matrix4 {
  placementMatrix(p, groundY(p.x, p.z), out);
  // World direction of the template's local +X under the yaw.
  const dx = Math.cos(p.yaw);
  const dz = -Math.sin(p.yaw);
  const dh =
    groundY(p.x + (dx * FENCE_SPAN_M) / 2, p.z + (dz * FENCE_SPAN_M) / 2) -
    groundY(p.x - (dx * FENCE_SPAN_M) / 2, p.z - (dz * FENCE_SPAN_M) / 2);
  return out.multiply(
    new THREE.Matrix4().set(1, 0, 0, 0, dh / FENCE_SPAN_M, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
  );
}

/** One instanced prop kind with a near/far LOD pair. */
class LodInstances {
  readonly near: THREE.InstancedMesh;
  readonly far: THREE.InstancedMesh;
  private readonly positions: THREE.Vector3[];

  constructor(
    near: { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] },
    far: { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] },
    private readonly matrices: THREE.Matrix4[],
    private readonly colors: THREE.Color[] | null,
  ) {
    const n = Math.max(1, matrices.length);
    this.near = new THREE.InstancedMesh(near.geometry, near.material, n);
    this.far = new THREE.InstancedMesh(far.geometry, far.material, n);
    this.positions = matrices.map((m) => new THREE.Vector3().setFromMatrixPosition(m));
    for (const mesh of [this.near, this.far]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh === this.near;
      mesh.receiveShadow = true;
    }
  }

  repartition(camera: THREE.Vector3): void {
    let n = 0;
    let f = 0;
    const near2 = LOD_NEAR_M * LOD_NEAR_M;
    const cull2 = LOD_CULL_M * LOD_CULL_M;
    this.matrices.forEach((m, i) => {
      const d2 = this.positions[i]!.distanceToSquared(camera);
      if (d2 > cull2) return;
      const target = d2 < near2 ? this.near : this.far;
      const k = target === this.near ? n++ : f++;
      target.setMatrixAt(k, m);
      if (this.colors) target.setColorAt(k, this.colors[i]!);
    });
    this.near.count = n;
    this.far.count = f;
    for (const mesh of [this.near, this.far]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose(): void {
    this.near.dispose();
    this.far.dispose();
  }
}

function templateMesh(t: PropTemplate): {
  geometry: THREE.BufferGeometry;
  material: THREE.Material[];
} {
  return { geometry: t.frame.geometry, material: t.frame.materials };
}

export function buildMountainLanguage(
  plan: readonly PropPlacement[],
  library: ParkLibrary,
  groundY: (x: number, z: number) => number,
): MountainLanguageVisuals {
  const group = new THREE.Group();
  group.name = 'pinepeak-mountain-language';
  const disposables: Array<{ dispose(): void }> = [];
  const faceMaterials = new Map<string, FaceMaterial>();
  const facesByPiste = new Map<string, FaceMaterial[]>();

  const faceFor = (p: PropPlacement, aspect: number): FaceMaterial | null => {
    if (!p.face) return null;
    const key = faceKey(p.face);
    let fm = faceMaterials.get(key);
    if (!fm) {
      fm = new FaceMaterial(p.face, aspect);
      faceMaterials.set(key, fm);
      if (p.face.kind === 'start') {
        const list = facesByPiste.get(p.face.pisteId) ?? [];
        list.push(fm);
        facesByPiste.set(p.face.pisteId, list);
      }
    }
    return fm;
  };

  // --- static one-offs: frames baked per material, faces per content ---
  for (const [kind, key] of STATIC_KINDS) {
    const template = library[key] as PropTemplate;
    const items = plan.filter((p) => p.kind === kind);
    if (items.length === 0) continue;
    const matrices = items.map((p) => placementMatrix(p, groundY(p.x, p.z)));
    for (const mesh of bakeTemplate(template.frame, matrices)) {
      group.add(mesh);
      disposables.push(mesh.geometry);
    }
    if (!template.face || !template.faceSize) continue;
    const aspect = template.faceSize.w / Math.max(1e-3, template.faceSize.h);
    // Faces sharing content merge into one mesh (the corral banners).
    const byMaterial = new Map<FaceMaterial, THREE.BufferGeometry[]>();
    items.forEach((p, i) => {
      const fm = faceFor(p, aspect);
      if (!fm) return;
      const list = byMaterial.get(fm) ?? [];
      list.push(template.face!.clone().applyMatrix4(matrices[i]!));
      byMaterial.set(fm, list);
    });
    for (const [fm, geos] of byMaterial) {
      const merged = geos.length === 1 ? geos[0]! : mergeFaces(geos);
      const mesh = new THREE.Mesh(merged, fm.material);
      mesh.receiveShadow = true;
      group.add(mesh);
      disposables.push(merged);
    }
  }

  // --- instanced props with LOD ---
  const lodSets: LodInstances[] = [];
  const addLod = (
    pair: LodPair,
    items: PropPlacement[],
    tinted: boolean,
    matrixFor: (p: PropPlacement) => THREE.Matrix4 = (p) => placementMatrix(p, groundY(p.x, p.z)),
  ): void => {
    if (items.length === 0) return;
    const matrices = items.map(matrixFor);
    const colors = tinted ? items.map((p) => new THREE.Color(p.color ?? 0xffffff)) : null;
    const set = new LodInstances(templateMesh(pair.near), templateMesh(pair.far), matrices, colors);
    group.add(set.near, set.far);
    lodSets.push(set);
  };
  addLod(
    library.fence,
    plan.filter((p) => p.kind === 'fence'),
    false,
    (p) => fenceMatrix(p, groundY),
  );
  addLod(
    library.flag,
    plan.filter((p) => p.kind === 'flag'),
    true,
  );
  // Markers: the post is shared; each piste gets its own plaque material.
  const markers = plan.filter((p) => p.kind === 'marker');
  addLod(library.marker, markers, false);
  const markerFace = library.marker.near.face;
  if (markerFace) {
    const byPiste = new Map<string, PropPlacement[]>();
    for (const m of markers) {
      const id = m.face?.kind === 'marker' ? m.face.pisteId : '';
      byPiste.set(id, [...(byPiste.get(id) ?? []), m]);
    }
    for (const items of byPiste.values()) {
      const fm = faceFor(items[0]!, 1);
      if (!fm) continue;
      const mesh = new THREE.InstancedMesh(markerFace, fm.material, items.length);
      const m4 = new THREE.Matrix4();
      items.forEach((p, i) => mesh.setMatrixAt(i, placementMatrix(p, groundY(p.x, p.z), m4)));
      mesh.computeBoundingSphere();
      group.add(mesh);
      disposables.push(mesh);
    }
  }
  // Snowbanks: three shapes, vertex-coloured snow, sunk a little so they sit.
  const snowMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    flatShading: true,
  });
  disposables.push(snowMat);
  library.snowbanks.forEach((variant, v) => {
    const items = plan.filter((p) => p.kind === 'snowbank' && (p.variant ?? 0) % 3 === v);
    addLod(
      {
        near: {
          frame: { geometry: variant.near, materials: [snowMat] },
          face: null,
          faceSize: null,
        },
        far: { frame: { geometry: variant.far, materials: [snowMat] }, face: null, faceSize: null },
      },
      items.map((p) => ({ ...p, lift: (p.lift ?? 0) - 0.15 })),
      false,
    );
  });

  let sinceLod = LOD_EVERY_SEC;
  const cameraPos = new THREE.Vector3();
  return {
    group,
    update(camera, dtSec) {
      sinceLod += dtSec;
      if (sinceLod < LOD_EVERY_SEC) return;
      sinceLod = 0;
      camera.getWorldPosition(cameraPos);
      for (const set of lodSets) set.repartition(cameraPos);
    },
    setRecords(best) {
      for (const [pisteId, list] of facesByPiste) for (const fm of list) fm.paint(best(pisteId));
    },
    dispose() {
      for (const d of disposables) d.dispose();
      for (const set of lodSets) set.dispose();
      for (const fm of faceMaterials.values()) fm.dispose();
      group.removeFromParent();
    },
  };
}

function mergeFaces(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  for (const key of ['position', 'normal', 'uv'] as const) {
    const size = key === 'uv' ? 2 : 3;
    const total = geos.reduce((n, g) => n + g.getAttribute(key).count, 0);
    const arr = new Float32Array(total * size);
    let o = 0;
    for (const g of geos) {
      const a = g.getAttribute(key).array as Float32Array;
      arr.set(a, o);
      o += a.length;
    }
    out.setAttribute(key, new THREE.BufferAttribute(arr, size));
  }
  for (const g of geos) g.dispose();
  out.computeBoundingSphere();
  return out;
}
