import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { VILLAGE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { PROP_SCALE } from './pinepeakScale';
import { paintGeometry } from './geometryPaint';

/**
 * Plaza LIFE: warm street lamps around the square and the people of the
 * arrival-area nodes (pinepeakNodes: fire pit, café terraces, lift queues) as
 * low-poly placeholder skiers until the rider crowd mounts. Two instanced
 * meshes for people (fixed-color body + tinted jacket).
 */

/**
 * Plaza street-lamp posts (world XZ): a tight ring of eight around the
 * southern half of the square (the northern half is where the pistes run
 * out). Shared with the string lights hung between them (pinepeakAmbience).
 */
export function plazaLampPositions(): Array<{ x: number; z: number; ring: 'inner' | 'outer' }> {
  const out: Array<{ x: number; z: number; ring: 'inner' | 'outer' }> = [];
  for (let deg = 200; deg <= 340; deg += 20) {
    const a = (deg * Math.PI) / 180;
    out.push({ x: VILLAGE.x + Math.cos(a) * 33, z: VILLAGE.z + Math.sin(a) * 33, ring: 'inner' });
  }
  return out;
}

const JACKETS = [0xe8412c, 0x2f6fe0, 0xf2b705, 0x2fae4e, 0x8e44ad, 0xff7a1a, 0x1abc9c, 0xf5f5f5];

/** Where a placeholder figure stands and which way it faces. */
export interface PlazaSpot {
  x: number;
  z: number;
  yaw: number;
}

export function buildPlazaLife(
  groundY: (x: number, z: number) => number,
  /** Where the crowd stands at first (the rider clones take over from here). */
  spots: readonly PlazaSpot[],
): {
  group: THREE.Group;
  /** Hides the placeholder figures once the rider crowd is mounted. */
  hidePeople(): void;
  dispose(): void;
} {
  const group = new THREE.Group();
  group.name = 'pinepeak-plaza-life';
  const disposables: Array<{ dispose(): void }> = [];

  // --- lamps ---
  const lampParts: THREE.BufferGeometry[] = [];
  const bulbParts: THREE.BufferGeometry[] = [];
  const lampAt = (x: number, z: number): void => {
    const y = groundY(x, z);
    const post = new THREE.CylinderGeometry(0.09, 0.12, 4.2, 6);
    post.translate(x, y + 2.1, z);
    lampParts.push(paintGeometry(post, new THREE.Color(0x2a2d33)));
    const cap = new THREE.ConeGeometry(0.42, 0.35, 6);
    cap.translate(x, y + 4.55, z);
    lampParts.push(paintGeometry(cap, new THREE.Color(0x2a2d33)));
    const bulb = new THREE.BoxGeometry(0.4, 0.45, 0.4);
    bulb.translate(x, y + 4.15, z);
    bulbParts.push(paintGeometry(bulb, new THREE.Color(0xffffff)));
  };
  for (const lamp of plazaLampPositions()) lampAt(lamp.x, lamp.z);
  const lampGeo = mergeGeometries(lampParts)!;
  const bulbGeo = mergeGeometries(bulbParts)!;
  for (const g of [...lampParts, ...bulbParts]) g.dispose();
  const lampMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.6,
    flatShading: true,
  });
  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xffe2a8,
    emissive: 0xffb347,
    emissiveIntensity: 1.1,
  });
  const lamps = new THREE.Mesh(lampGeo, lampMat);
  lamps.castShadow = true;
  group.add(lamps, new THREE.Mesh(bulbGeo, bulbMat));
  disposables.push(lampGeo, bulbGeo, lampMat, bulbMat);

  // --- people ---
  const body: THREE.BufferGeometry[] = [];
  const legs = new THREE.BoxGeometry(0.34, 0.8, 0.22);
  legs.translate(0, 0.4, 0);
  body.push(paintGeometry(legs, new THREE.Color(0x2c3038)));
  const head = new THREE.IcosahedronGeometry(0.15, 0);
  head.translate(0, 1.55, 0);
  body.push(paintGeometry(head, new THREE.Color(0xc99169)));
  const helmet = new THREE.IcosahedronGeometry(0.17, 0);
  helmet.scale(1, 0.75, 1);
  helmet.translate(0, 1.64, 0);
  body.push(paintGeometry(helmet, new THREE.Color(0x1e2126)));
  const boots = new THREE.BoxGeometry(0.38, 0.14, 0.34);
  boots.translate(0, 0.07, 0.04);
  body.push(paintGeometry(boots, new THREE.Color(0x1e2126)));
  const bodyGeo = mergeGeometries(body)!;
  for (const g of body) g.dispose();
  const jacketGeo = new THREE.BoxGeometry(0.44, 0.62, 0.28);
  jacketGeo.translate(0, 1.1, 0);
  jacketGeo.deleteAttribute('uv');
  const people = spots.map((p, i) => ({ ...p, color: JACKETS[i % JACKETS.length]! }));
  const bodyMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.7,
    flatShading: true,
  });
  const jacketMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 });
  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, people.length);
  const jackets = new THREE.InstancedMesh(jacketGeo, jacketMat, people.length);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  const personScale = new THREE.Vector3(PROP_SCALE, PROP_SCALE, PROP_SCALE);
  people.forEach((p, i) => {
    q.setFromEuler(new THREE.Euler(0, p.yaw, 0));
    m.compose(new THREE.Vector3(p.x, groundY(p.x, p.z) - 0.05, p.z), q, personScale);
    bodies.setMatrixAt(i, m);
    jackets.setMatrixAt(i, m);
    jackets.setColorAt(i, c.setHex(p.color));
  });
  for (const mesh of [bodies, jackets]) {
    mesh.castShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  disposables.push(bodyGeo, jacketGeo, bodyMat, jacketMat, bodies, jackets);

  return {
    group,
    hidePeople() {
      bodies.visible = false;
      jackets.visible = false;
    },
    dispose() {
      for (const d of disposables) d.dispose();
      group.removeFromParent();
    },
  };
}
