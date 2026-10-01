import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { applyAssetSurface } from './pinepeak/assetSurfaces';
import * as THREE from 'three';
import type { PisteDifficulty, SignDefinition } from '../../simulation/mountain/MountainDefinition';
import { seatOnGround } from './placement';
import { mirrorSafeBackface } from './mirrorSafeBackface';

/**
 * Navigation signs: colored canvas-texture panels on posts. Each sign is
 * re-seated onto the live terrain mesh at load time (same contract as lift
 * towers) so bake-time heights can never leave a sign floating or buried;
 * the baked JSON height is the fallback when the ray misses.
 */
const DIFFICULTY_BG: Record<PisteDifficulty, string> = {
  green: '#2f9e44',
  blue: '#1971c2',
  red: '#e03131',
  black: '#212529',
  orange: '#f08c00',
};

const POST_HEIGHT = 1.7;
/** Seat sink so grass-level gaps never show (shared placement contract). */
const SEAT_SINK_M = 0.12;
/** Canvas backing store: sharp lettering for close summit views. */
const CANVAS_W = 1024;
const CANVAS_H = 384;
const CANVAS_FONT = '700 104px system-ui, sans-serif';
/** Fixed anisotropy: keeps the text crisp at grazing descent angles. */
const TEXTURE_MAX_ANISOTROPY = 8;

export function buildSigns(
  signs: readonly SignDefinition[],
  groundY?: (x: number, z: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'mountain-signs';

  const postGeo = new THREE.CylinderGeometry(0.075, 0.1, POST_HEIGHT + 1.02, 12);
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x495057,
    roughness: 0.65,
    metalness: 0.35,
  });

  applyAssetSurface(postMat, 'metal', 2);
  const backingGeo = new RoundedBoxGeometry(2.72, 1.08, 0.13, 2, 0.035);
  const bracketGeo = new THREE.BoxGeometry(0.24, 0.13, 0.22);
  const boltGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.025, 8);
  boltGeo.rotateX(Math.PI / 2);
  const boltMat = new THREE.MeshStandardMaterial({
    color: 0xabb8bb,
    roughness: 0.38,
    metalness: 0.65,
  });
  for (const sign of signs) {
    // baked fallback: the seat plants the empty +1.2 m above ground
    const base = seatOnGround(
      groundY,
      sign.position.x,
      sign.position.z,
      sign.position.y - 1.2,
      SEAT_SINK_M,
    );

    const canvas = document.createElement('canvas');
    canvas.width = CANVAS_W;
    canvas.height = CANVAS_H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#f3f1e8';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = DIFFICULTY_BG[sign.difficulty];
    ctx.fillRect(18, 18, 175, canvas.height - 36);
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 120px system-ui';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      sign.difficulty === 'blue' ? '■' : sign.difficulty === 'green' ? '●' : '◆',
      105,
      canvas.height / 2,
    );
    ctx.fillStyle = '#52666b';
    ctx.font = '600 30px system-ui';
    ctx.textAlign = 'left';
    ctx.fillText('PINEPEAK  /  PISTAS', 228, 80);
    ctx.fillStyle = '#263e45';
    ctx.font = CANVAS_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(sign.label, 228, canvas.height * 0.55, 750);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = TEXTURE_MAX_ANISOTROPY;
    texture.generateMipmaps = true;
    const panelGeo = new THREE.PlaneGeometry(2.6, 1);
    const panelMat = new THREE.MeshBasicMaterial({
      map: texture,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    // The back of the panel would show the label backwards.
    mirrorSafeBackface(panelMat);
    const panel = new THREE.Mesh(panelGeo, panelMat);
    panel.position.set(sign.position.x, base + POST_HEIGHT + 0.55, sign.position.z);
    panel.rotation.y = sign.yawDeg * (Math.PI / 180);
    const frame = new THREE.Group();
    frame.position.copy(panel.position);
    frame.rotation.copy(panel.rotation);
    const backing = new THREE.Mesh(backingGeo, postMat);
    backing.position.z = -0.085;
    backing.castShadow = true;
    backing.receiveShadow = true;
    frame.add(backing);
    for (const y of [-0.3, 0.3]) {
      const bracket = new THREE.Mesh(bracketGeo, boltMat);
      bracket.position.set(0, y, -0.17);
      frame.add(bracket);
    }
    for (const x of [-1.24, 1.24])
      for (const y of [-0.44, 0.44]) {
        const bolt = new THREE.Mesh(boltGeo, boltMat);
        bolt.position.set(x, y, 0.015);
        frame.add(bolt);
      }

    const post = new THREE.Mesh(postGeo, postMat);
    const yaw = sign.yawDeg * (Math.PI / 180);
    post.position.set(
      sign.position.x - Math.sin(yaw) * 0.23,
      base + (POST_HEIGHT + 1.02) / 2,
      sign.position.z - Math.cos(yaw) * 0.23,
    );
    post.castShadow = true;

    group.add(post, panel, frame);
  }

  return group;
}
