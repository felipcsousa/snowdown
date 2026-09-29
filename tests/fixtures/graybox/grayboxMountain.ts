import type {
  LiftDefinition,
  MountainDefinition,
  PisteDefinition,
  RegionDefinition,
  SpawnPointDefinition,
} from '../../../src/simulation/mountain/MountainDefinition';
import type { Vec3 } from '../../../src/simulation/state/Vec3';
import {
  createTerrainGrid,
  gridWorldX,
  gridWorldZ,
  terrainHeightAt,
  type TerrainGrid,
} from '../../../src/simulation/mountain/TerrainGrid';

/**
 * GRAYBOX mountain (P7). Descartável como conteúdo, definitivo como contrato:
 * prova que MountainDefinition + TerrainGrid alimentam todos os sistemas.
 * Fixture só de testes: nenhum código de `src/` a importa.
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

// Base do lift na planície (P8): o runout NÃO drena mais por gravidade — o
// jogador patina (skate) até a zona de embarque. A montanha graybox é
// descartável; a regra nova é que nenhuma região navegável EXIGE inclinação.
const LIFT_BOTTOM = { x: 170, z: -1365 };
const LIFT_TOP = { x: 300, z: -70 };

/** Vocabulário de ids da graybox — consumers e testes referenciam, não re-digitam. */
export const GRAYBOX_IDS = {
  spawnSummit: 'spawn-summit',
  liftExit: 'lift-exit',
  startBlueA: 'start-blue-a',
  startRedA: 'start-red-a',
  startBlackA: 'start-black-a',
  finishBlue: 'finish-blue',
  finishRed: 'finish-red',
  finishBlack: 'finish-black',
  boardingRegion: 'board-main',
  liftMain: 'lift-main',
} as const;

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

/** Superfície da montanha SEM o pátio da estação superior (usada p/ derivar
 *  a altura do pátio sem dependência circular). */
function baseSurface(x: number, z: number): number {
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

  // Ondulação orgânica suave (P8): rolos legíveis off-piste, nunca uma
  // sequência de saltos (amplitude submetro na prática; o surface follow
  // absorve o residual). Some no leque superior e na planície da base.
  const undulation = 1.2 * Math.sin(x * 0.006 + z * 0.004) * Math.sin(z * 0.007 - x * 0.003);
  h += undulation * smoothstep(-320, -160, z) * smoothstep(-1300, -1180, z);

  // Platô do summit (bacia leve no topo).
  const dSummit = Math.hypot(x, z - SUMMIT_Z);
  h = mix(h, 556, 1 - smoothstep(35, 70, dSummit));

  // Planície da base (finish + lift base + runout). P8: plana de verdade —
  // quem chega parado patina até o lift (nada de funil artificial).
  h = mix(h, 40, smoothstep(BASE_PLAIN_Z, BASE_PLAIN_Z - 120, z));

  // Conteção: paredões de borda (sem paredes invisíveis).
  h += 100 * smoothstep(520, 690, Math.abs(x));
  h += 80 * smoothstep(BASE_PLAIN_Z - 90, -1555, z);
  h += 80 * smoothstep(60, 140, z);
  return h;
}

/** Altura do pátio: levemente ACIMA da superfície local — o desembarque
 *  desliza na direção dos inícios de pista. */
const EXIT_PAD_Y = baseSurface(LIFT_TOP.x, LIFT_TOP.z) + 3;

/** Superfície base da montanha (antes do grooming dos corredores): a
 *  superfície sem pátio + o pátio da estação superior misturado. */
export function grayboxBaseHeight(x: number, z: number): number {
  const h = baseSurface(x, z);
  const dPad = Math.hypot(x - LIFT_TOP.x, z - LIFT_TOP.z);
  return mix(h, EXIT_PAD_Y, 1 - smoothstep(28, 55, dPad));
}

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

// Spawn no alto do corredor groomed (10 m acima da start-red). P8: o platô
// plano não é mais uma sentença (skate existe), mas o corredor continua
// dando fluxo/orientação imediata de linha — escolha espacial pelas placas.
const SPAWN_SUMMIT: SpawnPointDefinition = {
  id: GRAYBOX_IDS.spawnSummit,
  position: { x: 0, y: 0, z: -50 },
  yawDeg: 0,
};

// Saída alinhada à linha de drenagem da encosta leste: o desembarque
// desliza direto para o leque de starts (gate do black em (233,−260)).
const SPAWN_LIFT_EXIT: SpawnPointDefinition = {
  id: GRAYBOX_IDS.liftExit,
  position: { x: 230, y: 0, z: -120 },
  yawDeg: -13,
};

const REGIONS: RegionDefinition[] = [
  // Starts no leque superior (z≈−200, sobre os corredores, ~40 m ABAIXO do
  // pátio de desembarque): a descida natural de quem sai do lift cruza uma
  // start region — escolha espacial das três linhas no mesmo leque.
  // Associação explícita largada → chegada (P12.1 B): cada linha só conclui
  // no seu próprio gate da bacia.
  {
    id: GRAYBOX_IDS.startBlueA,
    kind: 'run-start',
    position: { x: -245, y: 0, z: -200 },
    radius: 24,
    finishRegionIds: [GRAYBOX_IDS.finishBlue],
  },
  {
    id: GRAYBOX_IDS.startRedA,
    kind: 'run-start',
    position: { x: -49, y: 0, z: -200 },
    radius: 24,
    finishRegionIds: [GRAYBOX_IDS.finishRed],
  },
  {
    id: GRAYBOX_IDS.startBlackA,
    kind: 'run-start',
    position: { x: 233, y: 0, z: -260 },
    radius: 26,
    finishRegionIds: [GRAYBOX_IDS.finishBlack],
  },
  // Três zonas de finish (uma por linha); da bacia da base patina-se até o
  // lift para outra voltada.
  {
    id: GRAYBOX_IDS.finishBlue,
    kind: 'run-finish',
    position: { x: 10, y: 0, z: -1330 },
    radius: 30,
  },
  {
    id: GRAYBOX_IDS.finishRed,
    kind: 'run-finish',
    position: { x: 45, y: 0, z: -1332 },
    radius: 30,
  },
  // black termina mais a leste: o gate fica na borda da bacia, no encontro
  // do runout do black com a planície (x 135–195).
  {
    id: GRAYBOX_IDS.finishBlack,
    kind: 'run-finish',
    position: { x: 165, y: 0, z: -1345 },
    radius: 34,
  },
  {
    id: GRAYBOX_IDS.boardingRegion,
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

/**
 * Regressão isotônica NÃO-crescente (PAVA). Torna o perfil groomado
 * monotônico SEM degraus: cada subida (feature cruzada pelo corredor) vira
 * um pool plano médio — ao contrário do clamp por amostra, que criava
 * quinas convexas lançando o jogador balisticamente (P8).
 */
function isotonicDecreasing(values: number[]): number[] {
  const blocks: Array<{ value: number; count: number }> = [];
  for (const v of values) {
    blocks.push({ value: v, count: 1 });
    while (
      blocks.length >= 2 &&
      blocks[blocks.length - 2]!.value < blocks[blocks.length - 1]!.value
    ) {
      const b = blocks.pop()!;
      const a = blocks.pop()!;
      blocks.push({
        value: (a.value * a.count + b.value * b.count) / (a.count + b.count),
        count: a.count + b.count,
      });
    }
  }
  const out: number[] = [];
  for (const block of blocks) {
    for (let i = 0; i < block.count; i++) out.push(block.value);
  }
  return out;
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

function liftPathWaypoints(terrainClearanceM: number): Vec3[] {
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
    // P8: arredonda os doglegs da LINHA (não só do perfil). O vinco XZ numa
    // dobra criava wrinkle de alturas através do corredor que lançava o
    // jogador no meio da pista groomada.
    const sx = smoothHeights(
      samples.map((sample) => sample.x),
      8,
      2,
    );
    const sz = smoothHeights(
      samples.map((sample) => sample.z),
      8,
      2,
    );
    for (let i = 0; i < samples.length; i++) {
      samples[i]!.x = sx[i]!;
      samples[i]!.z = sz[i]!;
    }
    const raw = samples.map((sample) => grayboxBaseHeight(sample.x, sample.z));
    let heights = smoothHeights(raw, 8, 3);
    if (spec.steepen !== undefined) {
      const yStart = heights[0]!;
      // Mais íngreme no meio, mas nunca cavando mais que 5 m abaixo do
      // terreno bruto (a planície da base permanece plana).
      heights = heights.map((y, i) => Math.max(yStart + (y - yStart) * spec.steepen!, raw[i]! - 5));
    }
    // Groomed = descida estrita (P8): PAVA torna o perfil monotônico sem
    // quinas; as juntas dos pools são arredondadas numa janela larga
    // (raio ≫ v²/g — sem lançamento balístico) e o residual vira trabalho
    // do surface follow.
    heights = isotonicDecreasing(heights);
    heights = smoothHeights(heights, 15, 2);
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

  // Assenta posições na MALHA assada (pós-grooming): starts ficam sobre
  // corredores; estações sobre a planície/fan onde realmente estão.
  const settle = (position: Vec3, offsetM: number): void => {
    position.y = terrainHeightAt(grid, position.x, position.z) + offsetM;
  };
  for (const region of REGIONS) settle(region.position, 0.5);
  settle(SPAWN_SUMMIT.position, 1);
  settle(SPAWN_LIFT_EXIT.position, 1);

  const path = liftPathWaypoints(12);
  const bottomStation = { x: LIFT_BOTTOM.x, y: 0, z: LIFT_BOTTOM.z };
  const topStation = { x: LIFT_TOP.x, y: 0, z: LIFT_TOP.z };
  settle(bottomStation, 0);
  settle(topStation, 0);
  const lift: LiftDefinition = {
    id: GRAYBOX_IDS.liftMain,
    name: 'SUMMIT CHAIRLIFT',
    type: 'chairlift',
    path,
    bottomStation,
    topStation,
    speedMetersPerSecond: 3,
    boardingRegionId: GRAYBOX_IDS.boardingRegion,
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
  for (const sign of definition.signs) settle(sign.position, 1.6);

  return { definition, terrain: grid };
}
