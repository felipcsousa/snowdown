import type {
  LiftDefinition,
  MountainDefinition,
  PisteDefinition,
  RegionDefinition,
  SpawnPointDefinition,
} from '../MountainDefinition';
import {
  createTerrainGrid,
  gridWorldX,
  gridWorldZ,
  terrainHeightAt,
  type TerrainGrid,
} from '../TerrainGrid';

/**
 * GRAYBOX mountain (P7). Descartável como conteúdo, definitivo como contrato:
 * prova que MountainDefinition + TerrainGrid alimentam todos os sistemas.
 * A substituição futura é `el_colorado.glb` + JSONs (docs/MOUNTAIN_BLENDER_CONTRACT.md).
 *
 * Mundo: 1 unidade = 1 metro. Descida para −Z (convenção do projeto).
 * Summit no norte (z≈0), base no sul (z≈−1400), encosta leste (x>0) abriga
 * red/black + lift, oeste (x<0) a blue.
 */

export interface GrayboxMountainRuntime {
  definition: MountainDefinition;
  terrain: TerrainGrid;
}

export interface GrayboxBuildOptions {
  /** Grid resolution. Runtime usa 5 m; testes podem usar 15–20 m. */
  cellSize?: number;
}

const SUMMIT_Z = 0;
const MID_BENCH_Z = -680;
const BASE_PLAIN_Z = -1330;

/** Perfil da crista ao longo de z (estações monótonas, interpolação coseno). */
const RIDGE_STATIONS: ReadonlyArray<{ z: number; y: number }> = [
  { z: 100, y: 575 },
  { z: 0, y: 560 },
  { z: -160, y: 505 },
  { z: -340, y: 415 },
  { z: -560, y: 330 },
  { z: MID_BENCH_Z, y: 300 },
  { z: -820, y: 262 },
  { z: -1020, y: 170 },
  { z: -1200, y: 70 },
  { z: BASE_PLAIN_Z, y: 43 },
  { z: -1560, y: 40 },
];

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Perfil da crista: linear entre estações — grade constante, sem mesetas
 * (interpolação cosseno criava patamares ~planos nas juntas que prendiam o
 * jogador parado; o grooming dos corredores suaviza as quinas onde importa). */
function ridgeProfile(z: number): number {
  if (z >= RIDGE_STATIONS[0]!.z) return RIDGE_STATIONS[0]!.y;
  for (let i = 0; i < RIDGE_STATIONS.length - 1; i++) {
    const a = RIDGE_STATIONS[i]!;
    const b = RIDGE_STATIONS[i + 1]!;
    if (z > b.z) {
      const t = (z - a.z) / (b.z - a.z);
      return mix(a.y, b.y, t);
    }
  }
  return RIDGE_STATIONS[RIDGE_STATIONS.length - 1]!.y;
}

/** Superfície base da montanha (antes do grooming dos corredores). */
export function grayboxBaseHeight(x: number, z: number): number {
  let h = ridgeProfile(z);

  // Cúpula: flancos caem suavemente para |x| grande na face superior.
  const faceFactor = smoothstep(-1290, -1000, z) * smoothstep(60, -40, z);
  h -= (Math.abs(x) / 750) ** 2 * 70 * faceFactor;

  // Headwall leste: deixa o trecho médio do black mais íngreme.
  h += 40 * Math.exp(-((x - 230) ** 2 / (2 * 130 ** 2) + (z + 500) ** 2 / (2 * 175 ** 2)));
  // Compressão leste: concavidade no black (flat → íngreme → flat).
  h -= 45 * Math.exp(-((x - 240) ** 2 / (2 * 90 ** 2) + (z + 900) ** 2 / (2 * 90 ** 2)));
  // Bacia freeride entre blue lower e red (atalho off-piste natural).
  h -= 40 * Math.exp(-((x + 60) ** 2 / (2 * 150 ** 2) + (z + 950) ** 2 / (2 * 150 ** 2)));

  // Ondulação orgânica leve — some no leque superior (z > ~−320) para não
  // criar mínimas locais que prendem o jogador parado (sem propulsão).
  const undulation = 6 * Math.sin(x * 0.011 + z * 0.008) * Math.sin(z * 0.013 - x * 0.006);
  h += undulation * smoothstep(-320, -160, z) * smoothstep(-1300, -1180, z);

  // Platô do summit (bacia leve no topo).
  const dSummit = Math.hypot(x, z - SUMMIT_Z);
  h = mix(h, 556, 1 - smoothstep(35, 70, dSummit));

  if (!SKIP_EXIT_PAD) {
    // Pátio da estação superior do lift (levemente acima do entorno, p/
    // desembarque deslizar na direção dos inícios de pista).
    const dPad = Math.hypot(x - LIFT_TOP.x, z - LIFT_TOP.z);
    h = mix(h, EXIT_PAD_Y, 1 - smoothstep(28, 55, dPad));
  }

  // Planície da base (finish + lift base + runout).
  h = mix(h, 40, smoothstep(BASE_PLAIN_Z, BASE_PLAIN_Z - 120, z));

  // Funil de drenagem: ~4-6% apontando para a base do lift (a planície
  // pura é plana demais para deslizar — glide friction 0,035 exige ~2°).
  // Centro = (170, −1365) = LIFT_BOTTOM/zona de embarque (literal p/ TDZ).
  h -= 18 * Math.exp(-((x - 170) ** 2 / (2 * 130 ** 2) + (z + 1365) ** 2 / (2 * 60 ** 2)));

  // Conteção: paredões de borda (sem paredes invisíveis).
  h += 100 * smoothstep(520, 690, Math.abs(x));
  h += 80 * smoothstep(BASE_PLAIN_Z - 90, -1555, z);
  h += 80 * smoothstep(60, 140, z);
  return h;
}

/**
 * Flag de módulo usada UMA vez, na inicialização, para derivar EXIT_PAD_Y
 * da superfície sem o próprio pátio (evita dependência circular).
 */
let SKIP_EXIT_PAD = true;

// --- Layout em XZ (x, z). y é derivado do perfil groomado de cada pista. ---

const BLUE_CENTERLINE_XZ: ReadonlyArray<[number, number]> = [
  [-80, -60],
  [-240, -190],
  [-330, -360],
  [-300, -540],
  [-235, MID_BENCH_Z - 15],
  [-130, -745],
  [-60, -870],
  [40, -1000],
  [-60, -1120],
  [-20, -1240],
  [0, -1310],
];

const RED_CENTERLINE_XZ: ReadonlyArray<[number, number]> = [
  [0, -60],
  [-60, -230],
  [40, -420],
  [130, -590],
  [40, -730],
  [120, -900],
  [70, -1060],
  [10, -1200],
  [0, -1310],
];

// Trecho superior do black deslocado para leste (sob a linha do lift): a
// descida natural do desembarque cruza o portão de start sem pilotagem fina.
const BLACK_CENTERLINE_XZ: ReadonlyArray<[number, number]> = [
  [240, -60],
  [235, -230],
  [225, -400],
  [180, -570],
  [260, -740],
  [230, -910],
  [300, -1080],
  [200, -1220],
  [120, -1310],
];

// Base do lift NO fundo do funil de drenagem: o runout inteiro desliza
// até a zona de embarque (nenhum ponto do plano fica abaixo do limiar de
// glide ~2°), então o jogador nunca fica preso na planície.
const LIFT_BOTTOM = { x: 170, z: -1365 };
const LIFT_TOP = { x: 300, z: -70 };

// Spawn no alto do corredor groomed (10 m acima da start-red): o platô do
// summit é plano demais para iniciar o deslize (sem propulsão de skate no
// modelo). A escolha de linha segue espacial — placas + geometria no topo.
const SPAWN_SUMMIT: SpawnPointDefinition = {
  id: 'spawn-summit',
  position: { x: 0, y: 0, z: -50 },
  yawDeg: 0,
};

// Saída alinhada POR CONSTRUÇÃO à linha reta até o portão do black
// ((230,−120) → (197,−260): yaw ≈ −13°): o desembarque desliza direto para
// a escolha de linha sem depender de pilotagem fina.
const SPAWN_LIFT_EXIT: SpawnPointDefinition = {
  id: 'lift-exit',
  position: { x: 230, y: 0, z: -120 },
  yawDeg: -13,
};

const EXIT_PAD_Y = (() => {
  const y = grayboxBaseHeight(LIFT_TOP.x, LIFT_TOP.z) + 3;
  SKIP_EXIT_PAD = false;
  return y;
})();

const REGIONS: RegionDefinition[] = [
  // Starts no leque superior (z≈−200, sobre os corredores, ~40 m ABAIXO do
  // pátio de desembarque): a descida natural de quem sai do lift cruza uma
  // start region — escolha espacial das três linhas no mesmo leque.
  { id: 'start-blue-a', kind: 'run-start', position: { x: -245, y: 0, z: -200 }, radius: 24 },
  { id: 'start-red-a', kind: 'run-start', position: { x: -49, y: 0, z: -200 }, radius: 24 },
  { id: 'start-black-a', kind: 'run-start', position: { x: 233, y: 0, z: -260 }, radius: 26 },
  { id: 'finish-base', kind: 'run-finish', position: { x: 40, y: 0, z: -1330 }, radius: 24 },
  {
    id: 'board-main',
    kind: 'lift-boarding',
    position: { x: LIFT_BOTTOM.x, y: 0, z: LIFT_BOTTOM.z },
    radius: 22,
  },
];

interface PathSample {
  x: number;
  z: number;
  s: number;
}

/** Reamostra a polilinha (XZ) em passos ~fixos de arco. */
function resampleXZ(points: ReadonlyArray<[number, number]>, step: number): PathSample[] {
  const samples: PathSample[] = [];
  let s = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const [ax, az] = points[i]!;
    const [bx, bz] = points[i + 1]!;
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.round(len / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      samples.push({ x: ax + (bx - ax) * t, z: az + (bz - az) * t, s: s + len * t });
    }
    s += len;
  }
  const [lx, lz] = points[points.length - 1]!;
  samples.push({ x: lx, z: lz, s });
  return samples;
}

/** Média móvel circular, `passes` iterações — remove quinas do perfil. */
function smoothHeights(values: number[], windowRadius: number, passes: number): number[] {
  let current = values;
  for (let p = 0; p < passes; p++) {
    const next = new Array<number>(values.length);
    for (let i = 0; i < current.length; i++) {
      let sum = 0;
      let count = 0;
      for (let k = -windowRadius; k <= windowRadius; k++) {
        const j = Math.min(current.length - 1, Math.max(0, i + k));
        sum += current[j]!;
        count += 1;
      }
      next[i] = sum / count;
    }
    current = next;
  }
  return current;
}

/** Kicker (jump): sobe `height` em `rampLen` e volta em `dropLen` no arco. */
function bakeKicker(samples: PathSample[], heights: number[], sJump: number): void {
  const rampLen = 9;
  const dropLen = 5;
  const height = 3.2;
  for (let i = 0; i < samples.length; i++) {
    const ds = samples[i]!.s - sJump;
    if (ds >= 0 && ds <= rampLen) {
      heights[i]! += height * (ds / rampLen);
    } else if (ds > rampLen && ds <= rampLen + dropLen) {
      heights[i]! -= height * ((ds - rampLen) / dropLen);
    }
  }
}

interface GroomedPiste {
  piste: PisteDefinition;
  samples: PathSample[];
  heights: number[];
}

/** Corredor: mistura o perfil groomado na malha dentro da largura + blending. */
function groomCorridor(grid: TerrainGrid, groomed: GroomedPiste, pisteIndex: number): void {
  const reach = groomed.piste.width / 2 + 12;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const sample of groomed.samples) {
    minX = Math.min(minX, sample.x);
    maxX = Math.max(maxX, sample.x);
    minZ = Math.min(minZ, sample.z);
    maxZ = Math.max(maxZ, sample.z);
  }

  const colMin = Math.max(0, Math.floor((minX - reach - grid.originX) / grid.cellSize));
  const colMax = Math.min(grid.cols - 1, Math.ceil((maxX + reach - grid.originX) / grid.cellSize));
  const rowMin = Math.max(0, Math.floor((minZ - reach - grid.originZ) / grid.cellSize));
  const rowMax = Math.min(grid.rows - 1, Math.ceil((maxZ + reach - grid.originZ) / grid.cellSize));

  for (let row = rowMin; row <= rowMax; row++) {
    const z = gridWorldZ(grid, row);
    for (let col = colMin; col <= colMax; col++) {
      const x = gridWorldX(grid, col);
      let bestD2 = Infinity;
      let bestIdx = 0;
      for (let i = 0; i < groomed.samples.length; i++) {
        const sample = groomed.samples[i]!;
        const dx = x - sample.x;
        const dz = z - sample.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
      const d = Math.sqrt(bestD2);
      if (d > reach) continue;
      const w = 1 - smoothstep(groomed.piste.width / 2, reach, d);
      const idx = row * grid.cols + col;
      grid.heights[idx] = mix(grid.heights[idx]!, groomed.heights[bestIdx]!, w);
      if (d < groomed.piste.width / 2) grid.groomed[idx] = pisteIndex + 1;
    }
  }
}

function liftPathWaypoints(terrainClearanceM: number): Vec3List {
  const xz: ReadonlyArray<[number, number]> = [
    [LIFT_BOTTOM.x, LIFT_BOTTOM.z],
    [330, -1120],
    [380, -860],
    [390, -580],
    [370, -300],
    [LIFT_TOP.x, LIFT_TOP.z],
  ];
  return xz.map(([x, z]) => ({ x, y: grayboxBaseHeight(x, z) + terrainClearanceM, z }));
}

type Vec3List = { x: number; y: number; z: number }[];

/**
 * Constrói a montanha graybox completa: malha assada + definition.
 * Pura e determinística (sem RNG). `cellSize` menor = mais resolução.
 */
export function buildGrayboxMountain(options: GrayboxBuildOptions = {}): GrayboxMountainRuntime {
  const cellSize = options.cellSize ?? 5;
  const cols = Math.round(1400 / cellSize) + 1; // x ∈ [−700, +700]
  const rows = Math.round(1700 / cellSize) + 1; // z ∈ [−1560, +140]
  const grid = createTerrainGrid(cols, rows, cellSize, -700, -1560);

  for (let row = 0; row < rows; row++) {
    const z = gridWorldZ(grid, row);
    for (let col = 0; col < cols; col++) {
      grid.heights[row * cols + col] = grayboxBaseHeight(gridWorldX(grid, col), z);
    }
  }

  // Perfis groomados por pista.
  const pistesXZ: Array<{
    id: string;
    name: string;
    difficulty: PisteDefinition['difficulty'];
    width: number;
    xz: ReadonlyArray<[number, number]>;
    steepen?: number;
    kicker?: number;
  }> = [
    { id: 'blue-a', name: 'BLUE A', difficulty: 'blue', width: 22, xz: BLUE_CENTERLINE_XZ },
    { id: 'red-a', name: 'RED A', difficulty: 'red', width: 14, xz: RED_CENTERLINE_XZ },
    {
      id: 'black-a',
      name: 'BLACK A',
      difficulty: 'black',
      width: 8,
      xz: BLACK_CENTERLINE_XZ,
      steepen: 1.18,
      kicker: 0.55,
    },
  ];

  const groomedPistes: GroomedPiste[] = pistesXZ.map((spec) => {
    const samples = resampleXZ(spec.xz, 4);
    const raw = samples.map((sample) => grayboxBaseHeight(sample.x, sample.z));
    let heights = smoothHeights(raw, 8, 3);
    if (spec.steepen !== undefined) {
      const yStart = heights[0]!;
      // Mais íngreme no meio, mas nunca cavando mais que 5 m abaixo do
      // terreno bruto (a planície da base permanece plana).
      heights = heights.map((y, i) => Math.max(yStart + (y - yStart) * spec.steepen!, raw[i]! - 5));
    }
    // Groomed = descida estrita: rolos de ~1 m do terreno bruto viram flats.
    for (let i = 1; i < heights.length; i++) {
      heights[i] = Math.min(heights[i]!, heights[i - 1]!);
    }
    if (spec.kicker !== undefined) {
      const totalS = samples[samples.length - 1]!.s;
      bakeKicker(samples, heights, totalS * spec.kicker);
    }
    return {
      piste: {
        id: spec.id,
        name: spec.name,
        difficulty: spec.difficulty,
        centerline: [],
        width: spec.width,
        startRegionId: `start-${spec.id}`,
      },
      samples,
      heights,
    };
  });

  groomedPistes.forEach((groomed, index) => {
    groomCorridor(grid, groomed, index);
  });

  // Waypoints da definition seguem a superfície groomada (y exato do perfil).
  for (const groomed of groomedPistes) {
    groomed.piste.centerline = [];
    const stride = Math.max(1, Math.floor(groomed.samples.length / 14));
    for (let i = 0; i < groomed.samples.length; i += stride) {
      groomed.piste.centerline.push({
        x: groomed.samples[i]!.x,
        y: groomed.heights[i]!,
        z: groomed.samples[i]!.z,
      });
    }
    const last = groomed.samples.length - 1;
    groomed.piste.centerline.push({
      x: groomed.samples[last]!.x,
      y: groomed.heights[last]!,
      z: groomed.samples[last]!.z,
    });
  }

  // Regiões assentadas no terreno.
  for (const region of REGIONS) {
    // Assenta na MALHA assada (pós-grooming): starts ficam sobre corredores.
    region.position.y = terrainHeightAt(grid, region.position.x, region.position.z) + 0.5;
  }
  SPAWN_SUMMIT.position.y =
    terrainHeightAt(grid, SPAWN_SUMMIT.position.x, SPAWN_SUMMIT.position.z) + 1;
  SPAWN_LIFT_EXIT.position.y =
    terrainHeightAt(grid, SPAWN_LIFT_EXIT.position.x, SPAWN_LIFT_EXIT.position.z) + 1;

  const path = liftPathWaypoints(12);
  const lift: LiftDefinition = {
    id: 'lift-main',
    name: 'SUMMIT CHAIRLIFT',
    type: 'chairlift',
    path,
    bottomStation: {
      x: LIFT_BOTTOM.x,
      y: grayboxBaseHeight(LIFT_BOTTOM.x, LIFT_BOTTOM.z),
      z: LIFT_BOTTOM.z,
    },
    topStation: { x: LIFT_TOP.x, y: grayboxBaseHeight(LIFT_TOP.x, LIFT_TOP.z), z: LIFT_TOP.z },
    speedMetersPerSecond: 3,
    boardingRegionId: 'board-main',
    exitSpawnId: SPAWN_LIFT_EXIT.id,
    seatDropM: 4,
  };

  const definition: MountainDefinition = {
    id: 'graybox',
    name: 'Graybox Mountain',
    spawnPoints: [SPAWN_SUMMIT, SPAWN_LIFT_EXIT],
    pistes: groomedPistes.map((groomed) => groomed.piste),
    lifts: [lift],
    regions: REGIONS,
    signs: [
      { position: { x: -9, y: 0, z: -34 }, yawDeg: 180, label: '← BLUE', difficulty: 'blue' },
      { position: { x: 0, y: 0, z: -34 }, yawDeg: 180, label: '↓ RED', difficulty: 'red' },
      { position: { x: 9, y: 0, z: -34 }, yawDeg: 180, label: '→ BLACK', difficulty: 'black' },
    ],
  };
  for (const sign of definition.signs) {
    sign.position.y = terrainHeightAt(grid, sign.position.x, sign.position.z) + 1.6;
  }

  return { definition, terrain: grid };
}
