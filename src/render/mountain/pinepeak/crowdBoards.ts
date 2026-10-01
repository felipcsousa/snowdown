import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PROP_SCALE } from './pinepeakScale';

/**
 * The crowd's snowboards: one instanced mesh for all of them (a placeholder
 * slab until the Blender deck lands), one slot per figure or chair passenger.
 * Whoever owns a slot writes its matrix; a hidden board is a zero-scale one.
 */

export const BOARDS = [0x1d2026, 0xd94f2b, 0x2f6fd6, 0xf2f2f2, 0x1f9e7a, 0xe8c12c];
/** Boards are drawn at the crowd's stylised scale. */
export const BOARD_SCALE = new THREE.Vector3(PROP_SCALE, PROP_SCALE, PROP_SCALE);
/** Mid-boot along ankle→toe-base (same calibration as SnowboarderAvatar). */
const BOOT_CENTER_T = 0.73;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Board pose under a strapped rider, in the person's local frame: centred on
 * both mid-boots, length along the rear→front foot axis (measured on the
 * posed skeleton, so it follows whatever stance the clip authors).
 */
function bootsOnBoard(
  person: THREE.Object3D,
  body: THREE.Object3D,
): { center: THREE.Vector3; yaw: number } | null {
  const bones = new Map<string, THREE.Object3D>();
  body.traverse((o) => {
    if (/^(L|R)_(Foot|ToeBase)$/.test(o.name)) bones.set(o.name, o);
  });
  person.updateWorldMatrix(true, true);
  const mid: Record<string, THREE.Vector3> = {};
  for (const side of ['L', 'R']) {
    const a = bones.get(`${side}_Foot`);
    const t = bones.get(`${side}_ToeBase`);
    if (!a || !t) return null;
    const ankle = person.worldToLocal(a.getWorldPosition(new THREE.Vector3()));
    const toe = person.worldToLocal(t.getWorldPosition(new THREE.Vector3()));
    mid[side] = ankle.lerp(toe, BOOT_CENTER_T);
  }
  const l = mid.L!;
  const r = mid.R!;
  return {
    center: l.clone().add(r).multiplyScalar(0.5),
    yaw: Math.atan2(-(l.z - r.z), l.x - r.x),
  };
}

/**
 * Where the board lies under a strapped rider, as a matrix in the person's
 * frame. `person` must be posed in a riding clip, unrotated at the origin.
 */
export function boardUnderFeet(person: THREE.Object3D, body: THREE.Object3D): THREE.Matrix4 {
  const under = bootsOnBoard(person, body);
  if (!under) return new THREE.Matrix4().makeScale(PROP_SCALE, PROP_SCALE, PROP_SCALE);
  return new THREE.Matrix4().compose(
    new THREE.Vector3(under.center.x, -0.025, under.center.z),
    new THREE.Quaternion().setFromAxisAngle(UP, under.yaw),
    BOARD_SCALE,
  );
}

function boardGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1.5, 0.05, 0.3);
  g.deleteAttribute('uv');
  return g;
}

/**
 * Blender deck (glTF: length along Z, deck top at y = 0) re-framed for the
 * crowd (length along X, like boardGeometry), split into the tinted top
 * sheet and the untinted rest (base, edges, graphic) — instanceColor would
 * otherwise tint every material of the mesh.
 */
function splitBoard(
  board: THREE.Object3D,
): { top: THREE.BufferGeometry; rest: THREE.BufferGeometry; restMats: THREE.Material[] } | null {
  const toCrowd = new THREE.Matrix4().makeRotationY(Math.PI / 2);
  board.updateWorldMatrix(true, true);
  const rootInv = board.matrixWorld.clone().invert();
  const top: THREE.BufferGeometry[] = [];
  const rest: THREE.BufferGeometry[] = [];
  const restMats: THREE.Material[] = [];
  board.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const local = new THREE.Matrix4().multiplyMatrices(rootInv, o.matrixWorld).premultiply(toCrowd);
    const mats: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
    const groups = o.geometry.groups.length
      ? o.geometry.groups
      : [{ start: 0, count: Infinity, materialIndex: 0 }];
    for (const g of groups) {
      const mat = mats[g.materialIndex ?? 0]!;
      const part = extractGroup(o.geometry, g.start, g.count).applyMatrix4(local);
      if (mat.name === 'B_TOP') top.push(part);
      else {
        rest.push(part);
        restMats.push(mat);
      }
    }
  });
  if (top.length === 0 || rest.length === 0) return null;
  const topGeo = mergeGeometries(top);
  const restGeo = mergeGeometries(rest, true);
  for (const g of [...top, ...rest]) g.dispose();
  if (!topGeo || !restGeo) return null;
  return { top: topGeo, rest: restGeo, restMats };
}

/** Non-indexed copy of one draw range (position + normal only). */
function extractGroup(
  src: THREE.BufferGeometry,
  start: number,
  count: number,
): THREE.BufferGeometry {
  const flat = src.index ? src.toNonIndexed() : src.clone();
  const end = Math.min(start + count, flat.getAttribute('position').count);
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal'] as const) {
    const attr = flat.getAttribute(name) as THREE.BufferAttribute | undefined;
    if (!attr) continue;
    const arr = (attr.array as Float32Array).slice(start * 3, end * 3);
    out.setAttribute(name, new THREE.BufferAttribute(arr, 3));
  }
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  flat.dispose();
  return out;
}

/** Every board of the crowd: one instanced slab, then the Blender deck. */
export class BoardSet {
  private readonly slab: THREE.InstancedMesh;
  private model: THREE.InstancedMesh[] = [];
  private readonly deckLift = new THREE.Matrix4().makeTranslation(0, 0.025, 0);
  private readonly scratch = new THREE.Matrix4();
  private readonly zero = new THREE.Matrix4().makeScale(0, 0, 0);
  private readonly tint = new THREE.Color();
  private dirty = true;
  private dirtyColor = true;

  constructor(
    private readonly slots: number,
    private readonly group: THREE.Group,
    private readonly disposables: Array<{ dispose(): void }>,
  ) {
    const geo = boardGeometry();
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.4, metalness: 0.2 });
    this.slab = new THREE.InstancedMesh(geo, mat, slots);
    this.slab.castShadow = true;
    // Boards move with their riders: one static sphere would cull them.
    this.slab.frustumCulled = false;
    disposables.push(geo, mat);
    for (let i = 0; i < slots; i++) {
      this.slab.setMatrixAt(i, this.zero);
      this.slab.setColorAt(i, this.tint.setHex(BOARDS[0]!));
    }
    group.add(this.slab);
  }

  place(slot: number, matrix: THREE.Matrix4): void {
    this.slab.setMatrixAt(slot, matrix);
    if (this.model.length > 0) {
      // The slab's top sat 0.025 above its centre; the deck top is its origin.
      this.scratch.multiplyMatrices(matrix, this.deckLift);
      for (const mesh of this.model) mesh.setMatrixAt(slot, this.scratch);
    }
    this.dirty = true;
  }

  hide(slot: number): void {
    this.slab.setMatrixAt(slot, this.zero);
    for (const mesh of this.model) mesh.setMatrixAt(slot, this.zero);
    this.dirty = true;
  }

  colour(slot: number, index: number): void {
    this.tint.setHex(BOARDS[index % BOARDS.length]!);
    this.slab.setColorAt(slot, this.tint);
    this.model[0]?.setColorAt(slot, this.tint);
    this.dirtyColor = true;
  }

  /** Swaps in the Blender deck, keeping every pose and colour. */
  setModel(board: THREE.Object3D): void {
    if (this.model.length > 0 || this.slots === 0) return;
    const split = splitBoard(board);
    if (!split) return;
    const topMat = new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.1 });
    this.disposables.push(split.top, split.rest, topMat);
    const top = new THREE.InstancedMesh(split.top, topMat, this.slots);
    const rest = new THREE.InstancedMesh(split.rest, split.restMats, this.slots);
    const m = new THREE.Matrix4();
    for (let i = 0; i < this.slots; i++) {
      this.slab.getMatrixAt(i, m);
      m.multiply(this.deckLift);
      top.setMatrixAt(i, m);
      rest.setMatrixAt(i, m);
      this.slab.getColorAt(i, this.tint);
      top.setColorAt(i, this.tint);
    }
    for (const mesh of [top, rest]) {
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    this.slab.visible = false;
    this.model = [top, rest];
    this.dirty = true;
    this.dirtyColor = true;
  }

  flush(): void {
    if (this.dirty) {
      this.slab.instanceMatrix.needsUpdate = true;
      for (const mesh of this.model) mesh.instanceMatrix.needsUpdate = true;
      this.dirty = false;
    }
    if (this.dirtyColor) {
      if (this.slab.instanceColor) this.slab.instanceColor.needsUpdate = true;
      const top = this.model[0];
      if (top?.instanceColor) top.instanceColor.needsUpdate = true;
      this.dirtyColor = false;
    }
  }

  dispose(): void {
    this.slab.dispose();
    for (const mesh of this.model) mesh.dispose();
  }
}
