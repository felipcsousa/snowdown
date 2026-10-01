import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  extractPinePeakLibrary,
  meshTemplate,
  bakeTemplate,
} from '../../src/render/mountain/pinepeak/pinepeakLibrary';
import { buildForest } from '../../src/render/mountain/pinepeak/pinepeakForest';
import { buildTimingCabins } from '../../src/render/mountain/pinepeak/pinepeakCabins';
import { buildRescueSleds } from '../../src/render/mountain/pinepeak/pinepeakRescueSleds';
import { buildAmbientProps } from '../../src/render/mountain/pinepeak/pinepeakAmbientProps';
import {
  buildSnowguns,
  SNOWGUN_KINDS,
  type SnowgunTemplates,
} from '../../src/render/mountain/pinepeak/pinepeakSnowguns';
import { buildRocks } from '../../src/render/mountain/pinepeak/pinepeakRocks';

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xbad6e5);
const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.1, 500);
camera.position.set(30, 17, 36);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.shadowMap.enabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.append(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 3, 0);
controls.update();
scene.add(new THREE.HemisphereLight(0xe6f5ff, 0x64746c, 2));
const sun = new THREE.DirectionalLight(0xffead4, 3);
sun.position.set(-20, 30, 15);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -40, right: 40, top: 40, bottom: -40, far: 100 });
scene.add(sun);
const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(120, 120),
  new THREE.MeshStandardMaterial({ color: 0xf0f6f8, roughness: 0.96 }),
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const loader = new GLTFLoader();
const [main, ambient] = await Promise.all(
  ['pinepeak-library', 'ambient-props'].map((name) =>
    loader.loadAsync(`/assets/pinepeak/${name}.glb`),
  ),
);
const library = extractPinePeakLibrary(main!.scene, null, ambient!.scene);
const forest = buildForest(
  {
    core: [
      { x: -11, y: 0, z: -8, scale: 1 },
      { x: -17, y: 0, z: -2, scale: 0.95 },
      { x: -21, y: 0, z: -10, scale: 0.8 },
    ],
    far: [],
  },
  { near: library.pines, mid: library.pineMid!, far: library.pineFar },
);
scene.add(forest.group);
const cabins = buildTimingCabins([{ kind: 'timingHut', x: -5, z: -4, yaw: 0 }], () => 0);
scene.add(cabins.group);
const wildlife = buildAmbientProps(library.ambient!, () => 0, [
  { kind: 'fox', x: -8, z: 4, yaw: 0.4, zone: 'preview' },
  { kind: 'ibex', x: -13, z: 4, yaw: 0.4, zone: 'preview' },
]);
scene.add(wildlife.group);
const sleds = buildRescueSleds(() => 0);
sleds.group.children.forEach((c, i) => {
  c.matrix.identity().setPosition(-3 + i * 2.5, 0, 4);
});
scene.add(sleds.group);
const rocks = buildRocks([
  { x: -18, y: -0.5, z: 8, scale: 3, qx: 0, qy: 0, qz: 0, qw: 1, variant: 0 },
]);
scene.add(rocks.group);
const guns: SnowgunTemplates = {};
const gunModels = await Promise.all(
  SNOWGUN_KINDS.map((kind) => loader.loadAsync(`/assets/pinepeak/${kind}_gun.glb`)),
);
SNOWGUN_KINDS.forEach((kind, index) => {
  guns[kind] = meshTemplate(gunModels[index]!.scene, `${kind.toUpperCase()}_GUN`);
});
const snowguns = buildSnowguns(
  SNOWGUN_KINDS.map((kind, i) => ({
    kind,
    x: 4 + i * 5,
    z: 0,
    yaw: 0.25,
    baseY: 0,
    pisteId: 'preview',
  })),
  guns,
);
scene.add(snowguns.group);
for (const mesh of bakeTemplate(library.chair, [new THREE.Matrix4().makeTranslation(10, 1, -9)]))
  scene.add(mesh);
if (library.snowcat)
  for (const mesh of bakeTemplate(library.snowcat, [
    new THREE.Matrix4().makeTranslation(18, 0, -11),
  ]))
    scene.add(mesh);
document.querySelector('#status')!.textContent = 'Todos os modelos carregados';
let lodStarted: number | null = null;
document.querySelector('#lod')!.addEventListener('click', () => {
  lodStarted = performance.now() / 1000;
  controls.target.set(-15, 4, -5);
});
document.querySelector('#guns')!.addEventListener('click', () => {
  lodStarted = null;
  camera.position.set(19, 8, 16);
  controls.target.set(9, 2, 0);
  controls.update();
});
document.querySelector('#forest')!.addEventListener('click', () => {
  lodStarted = null;
  camera.position.set(-6, 7, 14);
  controls.target.set(-13, 3, -2);
  controls.update();
});
renderer.setAnimationLoop(() => {
  const t = performance.now() / 1000;
  if (lodStarted !== null) {
    camera.position.set(-15, 14, -5 + 220 - 100 * (0.5 - 0.5 * Math.cos((t - lodStarted) * 0.6)));
  }
  controls.update();
  forest.update(camera);
  snowguns.update(camera);
  wildlife.update(camera, t);
  rocks.update(camera);
  renderer.render(scene, camera);
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
