import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PINEPEAK_PRESENTATION } from '../../src/render/presentation';
import { applyAssetSurface } from '../../src/render/mountain/pinepeak/assetSurfaces';

/**
 * The new conifers (public/assets/pinepeak/pines.glb, tools/blender/
 * build_pines.py) beside today's, lit like the game (same sun, sky fill, tone
 * mapping and forest material): single trees, or a stand the way a piste
 * sees it.
 *
 *   npm run dev, then /tools/preview/pines.html  (?view=stand for the stands)
 */
const TILE_W = 1500;
const TILE_H = 700;
const sheet = document.getElementById('sheet') as HTMLCanvasElement;
const stand = new URLSearchParams(location.search).get('view') === 'stand';

const gl = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
gl.setSize(TILE_W, TILE_H);
gl.toneMapping = THREE.ACESFilmicToneMapping;
gl.toneMappingExposure = PINEPEAK_PRESENTATION.lighting.exposure;
gl.shadowMap.enabled = true;
gl.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9cc6ef);
scene.fog = new THREE.Fog(0xc9def2, 60, 260);
const { hemisphere, sun: sunProfile } = PINEPEAK_PRESENTATION.lighting;
scene.add(
  new THREE.HemisphereLight(hemisphere.skyColor, hemisphere.groundColor, hemisphere.intensity),
);
const sun = new THREE.DirectionalLight(0xfffaf2, sunProfile.intensity);
sun.position.set(-40, 55, 35);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.camera.left = -70;
sun.shadow.camera.right = 70;
sun.shadow.camera.top = 70;
sun.shadow.camera.bottom = -70;
sun.shadow.camera.far = 220;
sun.shadow.intensity = sunProfile.shadowIntensity;
scene.add(sun);
const snow = new THREE.Mesh(
  new THREE.PlaneGeometry(600, 600),
  new THREE.MeshStandardMaterial({ color: 0xf4f7fc, roughness: 0.95 }),
);
snow.rotation.x = -Math.PI / 2;
snow.receiveShadow = true;
scene.add(snow);

/** The forest's own material (pinepeakForest.ts). */
const material = new THREE.MeshStandardMaterial({
  vertexColors: true,
  flatShading: true,
  roughness: 0.92,
  metalness: 0,
});
applyAssetSurface(material, 'pine', 1.6);

const camera = new THREE.PerspectiveCamera(32, TILE_W / TILE_H, 0.5, 600);
const group = new THREE.Group();
scene.add(group);

function place(geometry: THREE.BufferGeometry, x: number, z: number, scale: number, turn: number) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, -0.25, z);
  mesh.scale.setScalar(scale);
  mesh.rotation.y = turn;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
}

function hash(i: number, k: number): number {
  const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function render(
  label: string,
  geometries: THREE.BufferGeometry[],
  ctx: CanvasRenderingContext2D,
  row: number,
) {
  group.clear();
  if (stand) {
    // A stand beside a piste: forty trees, mixed sizes, seen from a rider's eye.
    for (let i = 0; i < 46; i++) {
      const g = geometries[i % geometries.length]!;
      const x = -52 + hash(i, 1) * 104;
      const z = -70 + hash(i, 2) * 58;
      if (Math.abs(x) < 7 && z > -40) continue;
      place(g, x, z, 0.75 + hash(i, 3) * 0.75, hash(i, 4) * 6.28);
    }
    camera.position.set(0, 3.2, 26);
    camera.lookAt(0, 5.5, -30);
  } else {
    const gap = Math.min(9.5, 42 / geometries.length);
    geometries.forEach((g, i) => place(g, (i - (geometries.length - 1) / 2) * gap, 0, 1, 0.4 + i));
    camera.position.set(0, 6.5, 30);
    camera.lookAt(0, 5.6, 0);
  }
  gl.render(scene, camera);
  ctx.drawImage(gl.domElement, 0, row * TILE_H, TILE_W, TILE_H);
  ctx.fillStyle = '#12303f';
  ctx.font = '600 26px system-ui';
  const tris = geometries.map((g) => Math.round(triangles(g))).join(' / ');
  ctx.fillText(`${label}  ·  ${tris} triângulos`, 22, row * TILE_H + 38);
}

const triangles = (g: THREE.BufferGeometry): number => g.getAttribute('position').count / 3;

/** The named objects of a GLB as flat, vertex-coloured soups. */
async function soups(url: string, names: string[] | null): Promise<THREE.BufferGeometry[]> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const roots = names
    ? names.map((name) => gltf.scene.getObjectByName(name)!)
    : gltf.scene.children.filter((o) => o.name.startsWith('PINE_'));
  return roots.map((root) => {
    let found: THREE.BufferGeometry | null = null;
    root.updateWorldMatrix(true, true);
    root.traverse((o) => {
      if (found || !(o instanceof THREE.Mesh)) return;
      const g = (o.geometry as THREE.BufferGeometry).toNonIndexed();
      g.applyMatrix4(o.matrixWorld);
      g.deleteAttribute('uv');
      const color = g.getAttribute('color');
      if (color && color.itemSize !== 3) {
        const rgb = new Float32Array(color.count * 3);
        for (let i = 0; i < color.count; i++) {
          rgb[i * 3] = color.getX(i);
          rgb[i * 3 + 1] = color.getY(i);
          rgb[i * 3 + 2] = color.getZ(i);
        }
        g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
      }
      g.computeVertexNormals();
      found = g;
    });
    return found!;
  });
}

void Promise.all([
  soups('/assets/pinepeak/pinepeak-library.glb', ['PINE_A', 'PINE_B']),
  soups('/assets/pinepeak/pines.glb', null),
]).then(([current, fresh]) => {
  const rows: Array<[string, THREE.BufferGeometry[]]> = [
    ['Hoje', current],
    ['Novo', fresh],
  ];
  sheet.width = TILE_W;
  sheet.height = TILE_H * rows.length;
  const ctx = sheet.getContext('2d')!;
  rows.forEach(([label, geometries], row) => render(label, geometries, ctx, row));
  (window as unknown as { pinesReady: boolean }).pinesReady = true;
});
