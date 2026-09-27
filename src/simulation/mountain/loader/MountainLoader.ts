import type { Vec3 } from '../../state/Vec3';
import type {
  LiftDefinition,
  MountainDefinition,
  PisteDefinition,
  PisteDifficulty,
  RegionDefinition,
  SpawnPointDefinition,
  SignDefinition,
} from '../MountainDefinition';
import type {
  MountainSourceBundle,
  MountainSourceLift,
  MountainSourcePiste,
} from './MountainSourceData';

/**
 * MountainLoader (P9): the exporter/loader boundary. Converts Blender-space
 * exported content into the runtime `MountainDefinition` the P7 systems
 * already consume, failing loudly on anything malformed. Pure data — no
 * THREE, no fetch, no physics (docs/MOUNTAIN_BLENDER_CONTRACT.md, ADR-020).
 */

const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Display names per exported mountain id (the JSONs carry only the id). */
const MOUNTAIN_NAMES: Record<string, string> = {
  'el-colorado': 'El Colorado (blockout)',
  dream: 'DREAM Alpine Resort',
};

/** "LIFT_la_liebre" -> "lift-la-liebre" (deterministic, order-independent). */
export function normalizeObjectId(blenderName: string): string {
  if (!ID_PATTERN.test(blenderName)) {
    throw new Error(`MountainLoader: id inválido "${blenderName}" (use letras, números e _)`);
  }
  return blenderName.toLowerCase().replaceAll('_', '-');
}

/** Blender (x, y, z) Z-up -> runtime (x, y, z) Y-up. Downhill +Y -> -Z. */
export function blenderPointToRuntime(point: readonly number[]): Vec3 {
  if (point.length < 3 || point.some((v) => !Number.isFinite(v))) {
    throw new Error(`MountainLoader: ponto inválido ${JSON.stringify(point)}`);
  }
  return { x: point[0]!, y: point[2]!, z: -point[1]! };
}

/**
 * Yaw authored around Blender Z (0° faces +Y, the downhill/south) passes
 * through unchanged: runtime dir (sin yaw, -cos yaw) equals the mapped
 * Blender dir (dx, -dy). Kept as a named function so the convention has one
 * home and tests.
 */
export function blenderYawToRuntime(yawDeg: number): number {
  if (!Number.isFinite(yawDeg)) {
    throw new Error(`MountainLoader: yaw inválido ${yawDeg}`);
  }
  return yawDeg;
}

function requirePoints(id: string, points: readonly number[][], min: number): void {
  if (points.length < min) {
    throw new Error(`MountainLoader: ${id} precisa de >= ${min} pontos (tem ${points.length})`);
  }
}

function requireFinitePositions(id: string, points: readonly number[][]): void {
  for (const point of points) {
    if (point.length < 3 || point.some((v) => !Number.isFinite(v))) {
      throw new Error(`MountainLoader: ${id} tem posição inválida ${JSON.stringify(point)}`);
    }
  }
}

const DIFFICULTIES: readonly PisteDifficulty[] = ['green', 'blue', 'red', 'black'];

function isDifficulty(value: unknown): value is PisteDifficulty {
  return typeof value === 'string' && (DIFFICULTIES as readonly string[]).includes(value);
}

export interface BuildMountainOptions {
  /** Fails when set true and two objects normalize to the same id (default). */
  requireUniqueIds?: boolean;
}

/**
 * Converts + validates the exported bundle. Throws (loudly, in dev and tests)
 * on invalid metadata or broken references — never silently patches.
 */
export function buildMountainDefinition(
  source: MountainSourceBundle,
  _options: BuildMountainOptions = {},
): MountainDefinition {
  const { pistes, lifts, gameplay } = source;

  if (source.mountainId !== pistes.mountain || source.mountainId !== lifts.mountain) {
    throw new Error('MountainLoader: bundle mistura arquivos de montanhas diferentes');
  }
  for (const file of [pistes, lifts, gameplay]) {
    if (file.coordinate_system !== 'blender-z-up') {
      throw new Error(
        `MountainLoader: ${file.mountain} esperava blender-z-up, veio ${file.coordinate_system}`,
      );
    }
  }

  // --- pistes ---
  const pisteIds = new Set<string>();
  const pisteDefinitions: PisteDefinition[] = pistes.pistes.map((piste) =>
    buildPiste(piste, pisteIds),
  );

  // --- lifts ---
  const liftDefinitions: LiftDefinition[] = [];
  const liftIds = new Set<string>();
  for (const lift of lifts.lifts) {
    const id = normalizeObjectId(lift.id);
    if (liftIds.has(id) || pisteIds.has(id)) {
      throw new Error(`MountainLoader: id duplicado "${id}"`);
    }
    liftIds.add(id);
    liftDefinitions.push(buildLift(lift, id));
  }

  // --- gameplay ---
  const regions: RegionDefinition[] = [];
  const regionIds = new Set<string>();
  for (const region of gameplay.regions) {
    const id = normalizeObjectId(region.id);
    if (regionIds.has(id)) throw new Error(`MountainLoader: região duplicada "${id}"`);
    regionIds.add(id);
    requireFinitePositions(region.id, [region.position]);
    const position = blenderPointToRuntime(region.position);
    const radius = requirePositive(region.id, region.radius, 4, 120);
    if (region.kind === 'run-start') {
      // P12.1 B: a associação largada→chegadas é parte do contrato de dados —
      // o tipo da definition a exige; sem ela o autor está errando aqui.
      const ids = region.finish_region_ids;
      if (!ids || ids.length === 0) {
        throw new Error(`MountainLoader: run-start "${region.id}" sem finish_region_ids`);
      }
      regions.push({
        id,
        kind: 'run-start',
        position,
        radius,
        finishRegionIds: ids.map(normalizeObjectId),
      });
    } else if (region.kind === 'run-finish') {
      regions.push({ id, kind: 'run-finish', position, radius });
    } else {
      regions.push({ id, kind: 'lift-boarding', position, radius });
    }
  }

  const spawnPoints: SpawnPointDefinition[] = [];
  const spawnIds = new Set<string>();
  for (const spawn of gameplay.spawns) {
    const id = normalizeObjectId(spawn.id);
    if (spawnIds.has(id)) throw new Error(`MountainLoader: spawn duplicado "${id}"`);
    spawnIds.add(id);
    requireFinitePositions(spawn.id, [spawn.position]);
    spawnPoints.push({
      id,
      position: blenderPointToRuntime(spawn.position),
      yawDeg: blenderYawToRuntime(spawn.yaw_deg),
    });
  }

  const signs: SignDefinition[] = [];
  const signIds = new Set<string>();
  for (const sign of gameplay.signs) {
    const id = normalizeObjectId(sign.id);
    if (signIds.has(id)) throw new Error(`MountainLoader: placa duplicada "${id}"`);
    signIds.add(id);
    requireFinitePositions(sign.id, [sign.position]);
    if (!isDifficulty(sign.difficulty)) {
      throw new Error(`MountainLoader: ${sign.id} difficulty inválida "${sign.difficulty}"`);
    }
    signs.push({
      position: blenderPointToRuntime(sign.position),
      yawDeg: blenderYawToRuntime(sign.yaw_deg),
      label: sign.label,
      difficulty: sign.difficulty,
    });
  }

  validateReferences(pisteDefinitions, liftDefinitions, regions, spawnIds);

  return {
    id: source.mountainId,
    name: MOUNTAIN_NAMES[source.mountainId] ?? source.mountainId,
    spawnPoints,
    pistes: pisteDefinitions,
    lifts: liftDefinitions,
    regions,
    signs,
  };
}

function buildPiste(piste: MountainSourcePiste, usedIds: Set<string>): PisteDefinition {
  const id = normalizeObjectId(piste.id);
  if (usedIds.has(id)) throw new Error(`MountainLoader: id duplicado "${id}"`);
  usedIds.add(id);
  if (!isDifficulty(piste.difficulty)) {
    throw new Error(`MountainLoader: ${piste.id} difficulty inválida "${piste.difficulty}"`);
  }
  if (!Number.isFinite(piste.width) || piste.width < 4 || piste.width > 60) {
    throw new Error(`MountainLoader: ${piste.id} width fora do intervalo: ${piste.width}`);
  }
  requirePoints(piste.id, piste.points, 2);
  requireFinitePositions(piste.id, piste.points);
  if (typeof piste.start_region !== 'string') {
    throw new Error(`MountainLoader: ${piste.id} sem start_region`);
  }
  return {
    id,
    name: piste.display_label ?? id.toUpperCase(),
    difficulty: piste.difficulty,
    centerline: piste.points.map((point) => blenderPointToRuntime(point)),
    width: piste.width,
    startRegionId: normalizeObjectId(piste.start_region),
  };
}

function buildLift(lift: MountainSourceLift, id: string): LiftDefinition {
  if (lift.type !== 'chairlift') {
    throw new Error(`MountainLoader: ${lift.id} tipo desconhecido "${lift.type}"`);
  }
  requirePoints(lift.id, lift.path, 2);
  requireFinitePositions(lift.id, lift.path);
  requireFinitePositions(`${lift.id}.bottom_station`, [lift.bottom_station]);
  requireFinitePositions(`${lift.id}.top_station`, [lift.top_station]);
  if (!Number.isFinite(lift.speed_mps) || lift.speed_mps <= 0) {
    throw new Error(`MountainLoader: ${lift.id} speed_mps inválida`);
  }
  if (!Number.isFinite(lift.seat_drop_m) || lift.seat_drop_m < 0) {
    throw new Error(`MountainLoader: ${lift.id} seat_drop_m inválido`);
  }
  const path = lift.path.map((point) => blenderPointToRuntime(point));
  const bottom = path[0]!;
  const top = path[path.length - 1]!;
  if (top.y <= bottom.y + 20) {
    throw new Error(
      `MountainLoader: ${lift.id} precisa subir >= 20 m (ganho ${(top.y - bottom.y).toFixed(0)} m)`,
    );
  }
  return {
    id,
    name: lift.display_name,
    type: 'chairlift',
    path,
    bottomStation: blenderPointToRuntime(lift.bottom_station),
    topStation: blenderPointToRuntime(lift.top_station),
    speedMetersPerSecond: lift.speed_mps,
    boardingRegionId: normalizeObjectId(lift.boarding_region),
    exitSpawnId: normalizeObjectId(lift.exit_spawn),
    seatDropM: lift.seat_drop_m,
  };
}

function requirePositive(owner: string, value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`MountainLoader: ${owner} valor fora do intervalo [${min}, ${max}]: ${value}`);
  }
  return value;
}

function validateReferences(
  pistes: PisteDefinition[],
  lifts: LiftDefinition[],
  regions: RegionDefinition[],
  spawnIds: Set<string>,
): void {
  const regionById = new Map(regions.map((region) => [region.id, region] as const));
  for (const piste of pistes) {
    if (!regionById.has(piste.startRegionId)) {
      throw new Error(
        `MountainLoader: piste ${piste.id} referencia start region ausente "${piste.startRegionId}"`,
      );
    }
  }
  // P12.1 B: toda chegada associada precisa existir e SER uma run-finish.
  for (const region of regions) {
    if (region.kind !== 'run-start') continue;
    for (const finishId of region.finishRegionIds) {
      const target = regionById.get(finishId);
      if (!target || target.kind !== 'run-finish') {
        throw new Error(
          `MountainLoader: run-start "${region.id}" referencia chegada ausente/inválida "${finishId}"`,
        );
      }
    }
  }
  for (const lift of lifts) {
    if (!regionById.has(lift.boardingRegionId)) {
      throw new Error(
        `MountainLoader: lift ${lift.id} referencia embarque ausente "${lift.boardingRegionId}"`,
      );
    }
    if (!spawnIds.has(lift.exitSpawnId)) {
      throw new Error(
        `MountainLoader: lift ${lift.id} referencia spawn de saída ausente "${lift.exitSpawnId}"`,
      );
    }
  }
}
