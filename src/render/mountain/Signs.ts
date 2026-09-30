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
/** Canvas backing store (2× the old 256×96): legible at 80 m+. */
const CANVAS_W = 512;
const CANVAS_H = 192;
const CANVAS_FONT = 'bold 76px system-ui, sans-serif';
/** Fixed anisotropy: keeps the text crisp at grazing descent angles. */
const TEXTURE_MAX_ANISOTROPY = 8;

export function buildSigns(
  signs: readonly SignDefinition[],
  groundY?: (x: number, z: number) => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'mountain-signs';

  const postGeo = new THREE.CylinderGeometry(0.09, 0.09, POST_HEIGHT, 6);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x495057, roughness: 0.8 });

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
    ctx.fillStyle = DIFFICULTY_BG[sign.difficulty];
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = CANVAS_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sign.label, canvas.width / 2, canvas.height / 2);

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

    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(sign.position.x, base + POST_HEIGHT / 2, sign.position.z);
    post.castShadow = true;

    group.add(post, panel);
  }

  return group;
}
