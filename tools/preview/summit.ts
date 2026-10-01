import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { extractParkLibrary } from '../../src/render/mountain/pinepeak/parkLibrary';
import { buildMountainLanguage } from '../../src/render/mountain/pinepeak/mountainLanguageMesh';
import { buildSigns } from '../../src/render/mountain/Signs';
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbad6e5);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 150);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.append(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
scene.add(new THREE.HemisphereLight(0xe6f5ff, 0x64746c, 2));
const sun = new THREE.DirectionalLight(0xffead4, 3);
sun.position.set(-15, 25, 18);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, far: 100 });
scene.add(sun);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(100, 100),
  new THREE.MeshStandardMaterial({ color: 0xf0f6f8, roughness: 0.96 }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const gltf = await new GLTFLoader().loadAsync('/assets/pinepeak/park-library.glb');
const library = extractParkLibrary(gltf.scene);
const furniture = buildMountainLanguage(
  [
    {
      kind: 'startBoard',
      x: -8,
      z: 0,
      yaw: 0,
      face: {
        kind: 'start',
        pisteId: 'summit-line',
        name: 'Summit Line',
        difficulty: 'red',
        lengthM: 1810,
        dropM: 636,
        avgDeg: 19,
        features: 3,
        goldSec: 66,
      },
    },
    {
      kind: 'startGate',
      x: 4,
      z: -5,
      yaw: 0,
      face: { kind: 'startBanner', name: 'Summit Line', difficulty: 'red' },
    },
    {
      kind: 'finishArch',
      x: 22,
      z: -5,
      yaw: 0,
      face: { kind: 'finish', label: 'CHEGADA · BASE VILLAGE' },
    },
    {
      kind: 'startGate',
      x: 40,
      z: -5,
      yaw: 0,
      face: { kind: 'finish', label: 'CHEGADA · PINE BASE' },
    },
  ],
  library,
  () => 0,
);
scene.add(furniture.group);
scene.add(
  buildSigns(
    [{ position: { x: -14, y: 1.2, z: 5 }, yawDeg: 0, label: 'Pine Traverse', difficulty: 'blue' }],
    () => 0,
  ),
);
const views: Record<string, [number[], number[]]> = {
  plate: [
    [-12, 2.8, 10],
    [-14, 1.8, 5],
  ],
  board: [
    [-5, 3.0, 7],
    [-8, 1.9, 0],
  ],
  finish: [
    [26, 5, 16],
    [22, 3, -5],
  ],
  finishGate: [
    [44, 4, 11],
    [40, 2.7, -5],
  ],
  gate: [
    [8, 4, 11],
    [4, 2.7, -5],
  ],
};
const view = (id: string) => {
  const [eye, target] = views[id]!;
  camera.position.fromArray(eye!);
  controls.target.fromArray(target!);
  controls.update();
};
for (const id of Object.keys(views))
  document.querySelector(`#${id}`)!.addEventListener('click', () => view(id));
view('board');
document.querySelector('#status')!.textContent = 'Modelos e faces usados no jogo';
let previous = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  furniture.update(camera, (now - previous) / 1000);
  previous = now;
  controls.update();
  renderer.render(scene, camera);
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
