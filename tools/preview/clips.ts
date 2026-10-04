import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  fallClips,
  FALL_ANIM_SEC,
  RECOVER_ANIM_SEC,
} from '../../src/render/objects/riderAnimation';
import { fallRotations, fallStyleFor } from '../../src/render/objects/fallStyle';
import { DEFAULT_TUNING } from '../../src/simulation/tuning/SnowboardTuning';

/**
 * Contact sheet of one rider clip: the same pose library the game plays
 * (public/assets/characters/explorer-rigged.glb), sampled at equal steps and
 * laid side by side — for reviewing a clip authored in
 * tools/blender/animate_rider.py without riding to where it plays.
 *
 *   npm run dev, then /tools/preview/clips.html?clip=wave&view=front
 *
 * `?who=lia|teo|bento|guide` plays the clip on a member of staff
 * (public/assets/characters/staff.glb), `?who=crowd_beanie|crowd_parka|
 * crowd_retro|crowd_hoodie` on one of the crowd's looks (crowd.glb) and
 * `?who=hero` on the player's rider (rider-hero.glb) instead of the crowd's
 * rider.
 *
 * `?fall=<m/s>,<edge deg>` shows a whole fall instead, as the game plays it:
 * the fall's own clips plus the tumble and spin of fallStyle.ts, from the
 * moment the rider goes down until they are back up.
 */
/** The GLB is ~1 unit tall; the game draws it 1.8 m tall. */
const GAME_SCALE = 1.8;
const TUMBLE_PIVOT = 0.6 / GAME_SCALE;
const COLS = 3;
const ROWS = 2;
const FRAMES = COLS * ROWS;
const TILE = 400;

const params = new URLSearchParams(location.search);
const sheet = document.getElementById('sheet') as HTMLCanvasElement;
const clipSelect = document.getElementById('clip') as HTMLSelectElement;
const viewSelect = document.getElementById('view') as HTMLSelectElement;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(TILE, TILE);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xcfe1ea);
scene.add(new THREE.HemisphereLight(0xffffff, 0x8899a6, 2.2));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
sun.position.set(-2, 4, 3);
scene.add(sun);
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(1.4, 24),
  new THREE.MeshStandardMaterial({ color: 0xf2f6f8 }),
);
ground.rotation.x = -Math.PI / 2;
scene.add(ground);
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 20);

const VIEWS: Record<string, [number, number, number]> = {
  // The rider faces +Z in glTF: the front view looks back at them.
  front: [0.5, 0.75, 2.0],
  side: [2.0, 0.7, 0.15],
  back: [-0.5, 0.8, -2.0],
};

function draw(root: THREE.Object3D, mixer: THREE.AnimationMixer, clip: THREE.AnimationClip): void {
  const [x, y, z] = VIEWS[viewSelect.value] ?? VIEWS.front!;
  camera.position.set(x, y, z);
  camera.lookAt(0, 0.5, 0);
  sheet.width = TILE * COLS;
  sheet.height = TILE * ROWS;
  const ctx = sheet.getContext('2d')!;
  mixer.stopAllAction();
  const action = mixer.clipAction(clip);
  action.play();
  for (let i = 0; i < FRAMES; i++) {
    action.time = (clip.duration * i) / (FRAMES - 1) - (i === FRAMES - 1 ? 1e-4 : 0);
    mixer.update(0);
    root.updateMatrixWorld(true);
    renderer.render(scene, camera);
    const tx = (i % COLS) * TILE;
    const ty = Math.floor(i / COLS) * TILE;
    ctx.drawImage(renderer.domElement, tx, ty, TILE, TILE);
    ctx.fillStyle = '#17323f';
    ctx.font = '16px system-ui';
    ctx.fillText(`${clip.name} ${Math.round((i / (FRAMES - 1)) * 100)}%`, tx + 8, ty + 20);
  }
}

const who = params.get('who');

async function load(): Promise<{ root: THREE.Object3D; animations: THREE.AnimationClip[] }> {
  const loader = new GLTFLoader();
  const rider = await loader.loadAsync('/assets/characters/explorer-rigged.glb');
  if (!who) return { root: rider.scene, animations: rider.animations };
  // The staff share the rider's skeleton and borrow its clips.
  const hero = who === 'hero';
  // `crowd_<look>`: one of the crowd's own looks (crowd.glb).
  const crowd = who.startsWith('crowd_');
  const staff = await loader.loadAsync(
    `/assets/characters/${hero ? 'rider-hero' : crowd ? 'crowd' : 'staff'}.glb`,
  );
  const keep = hero ? 'rider_hero' : crowd ? who : `staff_${who}`;
  const drop: THREE.Object3D[] = [];
  staff.scene.traverse((o) => {
    if (o instanceof THREE.SkinnedMesh && o.name !== keep) drop.push(o);
  });
  for (const o of drop) o.removeFromParent();
  return { root: staff.scene, animations: rider.animations };
}

void load().then((gltf) => {
  const root = gltf.root;
  scene.add(root);
  const mixer = new THREE.AnimationMixer(root);
  for (const clip of gltf.animations) {
    const option = document.createElement('option');
    option.value = option.textContent = clip.name;
    clipSelect.append(option);
  }
  clipSelect.value = params.get('clip') ?? 'wave';
  viewSelect.value = params.get('view') ?? 'front';
  const redraw = (): void => {
    const clip = gltf.animations.find((a) => a.name === clipSelect.value);
    if (clip) draw(root, mixer, clip);
  };
  clipSelect.addEventListener('change', redraw);
  viewSelect.addEventListener('change', redraw);
  redraw();
  const tools = window as unknown as {
    clipSheet: (clip: string, view: string) => void;
    fallSheet: (speedMs: number, edgeDeg: number, view: string) => void;
  };
  tools.clipSheet = (clip, view) => {
    clipSelect.value = clip;
    viewSelect.value = view;
    redraw();
  };
  /** A fall from `speedMs` on the edge `edgeDeg` (+ = toe), start to end. */
  tools.fallSheet = (speedMs, edgeDeg, view) => {
    viewSelect.value = view;
    const style = fallStyleFor(speedMs, edgeDeg, edgeDeg);
    const clips = fallClips(style.side, style.kind);
    const downSec = DEFAULT_TUNING.fallDownSec;
    const total = downSec + RECOVER_ANIM_SEC;
    const [x, y, z] = VIEWS[viewSelect.value] ?? VIEWS.front!;
    camera.position.set(x * 1.15, y, z * 1.15);
    camera.lookAt(0, 0.45, 0);
    sheet.width = TILE * COLS;
    sheet.height = TILE * ROWS;
    const ctx = sheet.getContext('2d')!;
    // Most of the tiles on the way down: that is where the falls differ.
    const times = [0.08, 0.22, 0.4, 0.62, downSec, downSec + RECOVER_ANIM_SEC * 0.6];
    times.forEach((t, i) => {
      const down = t <= downSec;
      const name = down ? clips.fall : clips.recover;
      const clip = gltf.animations.find((a) => a.name === name)!;
      const share = down ? Math.min(1, t / FALL_ANIM_SEC) : (t - downSec) / RECOVER_ANIM_SEC;
      mixer.stopAllAction();
      const action = mixer.clipAction(clip);
      action.play();
      action.time = Math.min(clip.duration - 1e-4, clip.duration * share);
      mixer.update(0);
      const rot = fallRotations(style, down ? t / downSec : 1, down ? 0 : t - downSec);
      // The game turns the rider about the board's forward axis; the GLB's
      // board nose is +X and the rider faces +Z (toe side).
      root.position.set(0, 0, 0);
      root.rotation.set(0, 0, 0);
      root.rotateY(rot.spinRad);
      root.translateY(TUMBLE_PIVOT);
      root.rotateX(rot.rollRad);
      root.translateY(-TUMBLE_PIVOT);
      root.updateMatrixWorld(true);
      renderer.render(scene, camera);
      const tx = (i % COLS) * TILE;
      const ty = Math.floor(i / COLS) * TILE;
      ctx.drawImage(renderer.domElement, tx, ty, TILE, TILE);
      ctx.fillStyle = '#17323f';
      ctx.font = '16px system-ui';
      ctx.fillText(`${name} ${t.toFixed(2)} s of ${total.toFixed(1)}`, tx + 8, ty + 20);
    });
    root.position.set(0, 0, 0);
    root.rotation.set(0, 0, 0);
  };
  const fall = params.get('fall')?.split(',').map(Number);
  if (fall && fall.length === 2) tools.fallSheet(fall[0]!, fall[1]!, viewSelect.value);
});
