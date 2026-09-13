import * as THREE from 'three';
import type { PisteDifficulty, SignDefinition } from '../../simulation/mountain/MountainDefinition';

/**
 * Placeholder navigation signs at the summit (P7 §23): colored canvas-texture
 * panels on posts. Spatial choice happens in the terrain; signs only label it.
 */
const DIFFICULTY_BG: Record<PisteDifficulty, string> = {
  green: '#2f9e44',
  blue: '#1971c2',
  red: '#e03131',
  black: '#212529',
};

export function buildSigns(signs: readonly SignDefinition[]): THREE.Group {
  const group = new THREE.Group();
  group.name = 'mountain-signs';

  const postGeo = new THREE.CylinderGeometry(0.09, 0.09, 1.7, 6);
  const postMat = new THREE.MeshStandardMaterial({ color: 0x495057, roughness: 0.8 });

  for (const sign of signs) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = DIFFICULTY_BG[sign.difficulty];
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(sign.label, canvas.width / 2, canvas.height / 2);

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const panelGeo = new THREE.PlaneGeometry(2.6, 1);
    const panelMat = new THREE.MeshBasicMaterial({
      map: texture,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const panel = new THREE.Mesh(panelGeo, panelMat);
    panel.position.set(sign.position.x, sign.position.y + 0.55, sign.position.z);
    panel.rotation.y = sign.yawDeg * (Math.PI / 180);

    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(sign.position.x, sign.position.y - 0.85, sign.position.z);
    post.castShadow = true;

    group.add(post, panel);
  }

  return group;
}
