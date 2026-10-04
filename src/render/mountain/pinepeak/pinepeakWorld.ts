import {
  placeSnowguns,
  addSnowgunColliders,
  buildSnowguns,
  type SnowgunSpot,
} from './pinepeakSnowguns';
import { addRescueSledColliders, buildRescueSleds } from './pinepeakRescueSleds';
import * as THREE from 'three';
import type { TrimeshDesc } from '../../../physics/PhysicsWorld';
import type { PinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import type { LiftChairView, WorldFocus, WorldVisuals } from '../../Renderer';
import { buildPinePeakTerrain } from './pinepeakTerrainMesh';
import { CABLE_GAP_M, PinePeakLiftVisuals } from './pinepeakLifts';
import { buildForest, placeTrees, type TreeInstance } from './pinepeakForest';
import { buildRocks, placeRocks, type RockInstance } from './pinepeakRocks';
import { buildPisteFurniture, placePistePoles } from './pinepeakPisteFurniture';
import {
  jibColliders,
  kickerColliders,
  netColliders,
} from '../../../simulation/mountain/pinepeak/pinepeakFeatures';
import { buildJibs, buildKickers, buildTokens } from './pinepeakFeaturesMesh';
import { placeMountainLanguage } from './mountainLanguage';
import { buildMountainLanguage, type MountainLanguageVisuals } from './mountainLanguageMesh';
import type { PinePeakLibrary } from './pinepeakLibrary';
import { buildCrowd, type CrowdPlan, type CrowdVisuals } from './pinepeakCrowd';
import {
  nodeDepartures,
  nodeStanders,
  nodeStrollers,
  nodeTraffic,
  pisteHazards,
  solidHazards,
  yawToward,
  type StaffLook,
  type StaticCrowdPlan,
} from './pinepeakNodes';
import { INSTRUCTOR_JACKET } from './crowdFigure';
import { buildHelipad } from './pinepeakHelipad';
import { PROP_SCALE } from './pinepeakScale';
import {
  HELICOPTER_BOX,
  HELIPAD_RADIUS_M,
} from '../../../simulation/mountain/pinepeak/pinepeakInstructors';
import { buildInstructorMarks } from './pinepeakInstructorMarks';
import { LiftDepartures } from './pinepeakLiftDepartures';
import { LiftTraffic } from './pinepeakLiftTraffic';
import {
  buildPlazaLife,
  buildVillage,
  villageBuildings,
  villageCollisionGeometry,
  type BuildingFilter,
  type BuildingFootprint,
  type VillageBuilding,
} from './pinepeakVillage';
import { liftEndpoints } from './pinepeakNodes';
import {
  CORE_BOUNDS,
  LIFTS,
  PRIORITY_LANE,
  STATION_QUEUE_FENCES,
  SUMMIT_Y,
  VILLAGE,
  liftStationFrame,
  worldToStation,
} from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import { addLanguageColliders } from './pinepeakLanguageColliders';
import { buildTimingCabins } from './pinepeakCabins';
import { generatedMaterial } from './parkLibrary';
import { FoliageContact, type FoliageTouch } from './pinepeakFoliageContact';
import {
  buildNearDetail,
  addNearDetailColliders,
  placeNearDetail,
  type NearDetailProp,
} from './pinepeakNearDetail';
import type { PropPlacement } from './mountainLanguage';
import {
  BOARD_RACKS,
  BOARD_RACK_BOX,
  buildBoardRacks,
  type BoardRackVisuals,
} from './pinepeakBoardRacks';
import {
  SNOWCATS,
  SNOWCAT_BOX,
  buildSnowcats,
  snowcatBaseY,
  type SnowcatVisuals,
} from './pinepeakSnowcats';
import {
  addAmbientColliders,
  ambientBlocksStanding,
  ambientKeepOuts,
} from './pinepeakAmbientProps';
import { buildAmbience } from './pinepeakAmbience';
import { addStationColliders } from './pinepeakStations';
import { buildBeacons, placeBeacons, MAST_BOX, type BeaconMast } from './pinepeakBeacons';
import { buildBerms, placeEnclosure, type Berm } from './pinepeakEnclosure';
import {
  addLiftTowerColliders,
  addRockColliders,
  addTreeColliders,
  ObstacleColliderBuilder,
} from './pinepeakColliders';

/**
 * Deterministic scenery placement, computed ONCE per session and shared by
 * the physics obstacles (before the Simulation exists) and the visuals.
 */
export interface PinePeakScenery {
  /** Flag masts: the landmark of each arrival area. */
  beacons: BeaconMast[];
  snowguns: SnowgunSpot[];
  language: PropPlacement[];
  nearDetail: NearDetailProp[][];
  /** Snow berms that close in the village and the lift bases. */
  berms: Berm[];
  trees: { core: TreeInstance[]; far: TreeInstance[] };
  rocks: RockInstance[];
  buildings: BuildingFootprint[];
  /** Chalet specs + their collider boxes (computed once, shared by both). */
  village: VillageBuilding[];
  /** The crowd's static plan (plain data, cloneable to the main thread):
   *  who stands where and the routes everyone walks, cut around the same
   *  hazards the rider rides past — computed HERE, in the bake, so the
   *  visual assembly never re-runs placement or obstacle rasterisation. */
  crowd: StaticCrowdPlan;
  obstacles: TrimeshDesc;
  rideable: TrimeshDesc;
}

/** Buildings never stand on (or within 10 m of) a groomed piste. */
function pisteCorridorFilter(mountain: PinePeakMountain): BuildingFilter {
  const { grid } = mountain.terrain;
  return (x, z, radius) => {
    const reach = radius + 10;
    for (let dz = -reach; dz <= reach; dz += grid.cellSize) {
      for (let dx = -reach; dx <= reach; dx += grid.cellSize) {
        if (dx * dx + dz * dz > reach * reach) continue;
        const c = Math.round((x + dx - grid.originX) / grid.cellSize);
        const r = Math.round((z + dz - grid.originZ) / grid.cellSize);
        if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) continue;
        if (grid.groomed[r * grid.cols + c]! > 0) return true;
      }
    }
    return false;
  };
}

function nearDetailKeepClear(
  mountain: PinePeakMountain,
  snowguns: readonly SnowgunSpot[] = [],
): (x: number, z: number) => boolean {
  const { grid } = mountain.terrain;
  return (x, z) => {
    if (snowguns.some((p) => Math.hypot(x - p.x, z - p.z) < 6)) return true;
    const c = Math.round((x - grid.originX) / grid.cellSize);
    const r = Math.round((z - grid.originZ) / grid.cellSize);
    if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) return true;
    if (grid.groomed[r * grid.cols + c]! > 0) return true;
    return Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE.radius + 10;
  };
}

/** How far the forest and the snow guns keep from the bigger props (m). */
const LANGUAGE_KEEP_OUT_M: Partial<Record<string, number>> = {
  timingHut: 3,
  startGate: 12.5,
  finishArch: 10,
};

export function placePinePeakScenery(mountain: PinePeakMountain): PinePeakScenery {
  const village = villageBuildings(mountain.terrain.heightAt, pisteCorridorFilter(mountain));
  const buildings = village.map((b) => b.footprint);
  const keepOut = buildings.map((b) => ({
    x: b.x,
    z: b.z,
    radius: Math.hypot(b.width, b.depth) / 2 + 5,
  }));
  // Parked snowcats keep the forest and boulders off their footprint too.
  for (const cat of SNOWCATS) {
    keepOut.push({
      x: cat.x,
      z: cat.z,
      radius: Math.hypot(SNOWCAT_BOX.width, SNOWCAT_BOX.depth) / 2 + 3,
    });
  }
  // Ambient props (café terraces, snowmen, wildlife…) likewise.
  keepOut.push(...ambientKeepOuts());
  // The helipad and the sweep of the rotor over it.
  keepOut.push({
    x: mountain.helipad.position.x,
    z: mountain.helipad.position.z,
    radius: HELIPAD_RADIUS_M + 3,
  });
  // Beacons (village flag mast, base flag clusters) are placed before the
  // forest so the trees keep off them, then baked into the colliders below.
  const beacons = placeBeacons(mountain.terrain, mountain.definition.lifts, keepOut);
  for (const m of beacons) keepOut.push({ x: m.x, z: m.z, radius: 4 });
  const language = placeMountainLanguage(mountain);
  const languageKeepOut = language
    .filter((p) => p.kind !== 'snowbank')
    .map((p) => ({
      x: p.x,
      z: p.z,
      // The gate's towers stand out to ~11 m, the arch's feet to ~8.5 m.
      radius: LANGUAGE_KEEP_OUT_M[p.kind] ?? 7,
    }));
  const snowguns = placeSnowguns(mountain, [...keepOut, ...languageKeepOut]);
  for (const gun of snowguns) keepOut.push({ x: gun.x, z: gun.z, radius: 6 });
  const nearDetail = placeNearDetail(
    mountain.terrain.pisteProfiles,
    mountain.terrain.heightAt,
    nearDetailKeepClear(mountain, snowguns),
  );
  const trees = placeTrees(mountain.terrain, mountain.definition.lifts, keepOut);
  // Pine clusters and berms close in the arrival areas (never on gameplay).
  const enclosure = placeEnclosure(mountain.terrain, mountain.definition.lifts, keepOut, buildings);
  trees.core.push(...enclosure.trees);
  const liftSegments = mountain.definition.lifts.map((l) => {
    const { a, b } = liftEndpoints(l);
    return [a.x, a.z, b.x, b.z] as const;
  });
  const rocks = placeRocks(mountain.terrain, liftSegments).filter(
    (r) => !keepOut.some((o) => Math.hypot(r.x - o.x, r.z - o.z) < o.radius + r.scale),
  );
  const builder = new ObstacleColliderBuilder();
  const buildingMatrix = new THREE.Matrix4();
  for (const b of village) {
    const geometry = villageCollisionGeometry(b);
    builder.addGeometry(geometry, buildingMatrix);
    geometry.dispose();
  }
  addTreeColliders(builder, trees.core);
  addSnowgunColliders(builder, snowguns);
  addRockColliders(builder, rocks);
  addLiftTowerColliders(builder, mountain.definition.lifts, mountain.terrain.heightAt, CABLE_GAP_M);
  // Station piers, raised volume and cabin (placement shared with the visuals).
  addStationColliders(builder, mountain.definition.lifts, CABLE_GAP_M);
  const kickers = kickerColliders(mountain.kickers, mountain.terrain.heightAt);
  const park = new ObstacleColliderBuilder();
  park.addTrimesh(kickers);
  park.addTrimesh(jibColliders(mountain.jibs, mountain.terrain.heightAt));
  builder.addTrimesh(netColliders(mountain.nets, mountain.terrain.heightAt));
  // Snowboard racks are solid: the same spots the visuals bake (see
  // pinepeakBoardRacks.ts), seated the same way.
  for (const rack of BOARD_RACKS) {
    builder.addBox(
      rack.x,
      mountain.terrain.heightAt(rack.x, rack.z) - 0.06,
      rack.z,
      BOARD_RACK_BOX.width,
      BOARD_RACK_BOX.height,
      BOARD_RACK_BOX.depth,
      rack.yaw,
    );
  }
  // Flag masts: solid poles (thin, but a rider can hit one).
  for (const m of beacons) {
    builder.addBox(
      m.x,
      mountain.terrain.heightAt(m.x, m.z) - 0.3,
      m.z,
      MAST_BOX.width,
      m.height,
      MAST_BOX.depth,
      0,
    );
  }
  // Parked snowcats: solid too (seated on the lowest ground under the box).
  for (const cat of SNOWCATS) {
    builder.addBox(
      cat.x,
      snowcatBaseY(cat, mountain.terrain.heightAt),
      cat.z,
      SNOWCAT_BOX.width,
      SNOWCAT_BOX.height,
      SNOWCAT_BOX.depth,
      cat.yaw,
    );
  }
  // The parked helicopter: cabin and tail boom as one box behind the mast.
  {
    const { position, yaw } = mountain.helipad;
    const back = HELICOPTER_BOX.behindM * PROP_SCALE;
    builder.addBox(
      position.x - Math.sin(yaw) * back,
      position.y,
      position.z - Math.cos(yaw) * back,
      HELICOPTER_BOX.width * PROP_SCALE,
      HELICOPTER_BOX.height * PROP_SCALE,
      HELICOPTER_BOX.depth * PROP_SCALE,
      yaw,
    );
  }
  // Ambient props: the solid ones (café sets, snowmen, fire pit, igloo, benches).
  for (const pole of placePistePoles(mountain.terrain.pisteProfiles, mountain.terrain.heightAt)) {
    builder.addPrism(pole.x, pole.y, pole.z, 0.07, 2, 5);
  }
  addAmbientColliders(builder, mountain.terrain.heightAt);
  addRescueSledColliders(builder, mountain.terrain.heightAt);
  addLanguageColliders(builder, language, mountain.terrain.heightAt);
  addNearDetailColliders(builder, nearDetail);
  const obstacles = builder.build();
  const { pistes } = mountain.definition;
  // The crowd's corridors are cut from the SAME obstacle collider the rider
  // hits and the SAME language placement the scenery draws (one placement,
  // one rasterisation — both in the bake, never again on the main thread).
  const hazards = [
    ...pisteHazards({
      kickers: mountain.definition.kickers ?? [],
      jibs: mountain.definition.jibs ?? [],
      props: language,
    }),
    ...solidHazards(obstacles, mountain.terrain.heightAt, pistes),
  ];
  const crowd: StaticCrowdPlan = {
    standers: [
      ...nodeStanders((x, z) => ambientBlocksStanding(x, z) || onPriorityLane(x, z)),
      // The instructors, turned to the piste they teach on: each lesson has
      // its own teacher (ski-school red until their model has loaded).
      ...mountain.instructors.map((spot) => ({
        x: spot.position.x,
        z: spot.position.z,
        yaw: yawToward(spot.position.x, spot.position.z, spot.faces.x, spot.faces.z),
        zone: 'village' as const,
        role: 'teach' as const,
        jacket: INSTRUCTOR_JACKET,
        staff: INSTRUCTOR_OF[spot.lessonId] ?? 'lia',
      })),
      // The heliski guide, turned to whoever crosses the plaza.
      {
        x: mountain.guide.x,
        z: mountain.guide.z,
        yaw: yawToward(mountain.guide.x, mountain.guide.z, VILLAGE.x, VILLAGE.z),
        zone: 'village' as const,
        role: 'guide' as const,
        jacket: INSTRUCTOR_JACKET,
        staff: 'guide' as const,
      },
    ],
    strollers: nodeStrollers(),
    traffic: nodeTraffic(pistes, hazards),
    departures: nodeDepartures(pistes),
  };
  return {
    trees,
    snowguns,
    language,
    nearDetail,
    rocks,
    buildings,
    village,
    beacons,
    berms: enclosure.berms,
    crowd,
    obstacles,
    rideable: { ...park.build(), querySurface: 'ground' },
  };
}

export interface PinePeakWorldVisuals extends WorldVisuals {
  /** Swaps the procedural conifers and lift pieces for the Blender library
   *  (hot swap: the world is already mounted and riding). Idempotent. */
  applyLibrary(library: PinePeakLibrary): void;
}

/** Nobody stands on the player's way into a base station (zone and lane). */
function onPriorityLane(x: number, z: number): boolean {
  const fences = STATION_QUEUE_FENCES;
  for (const lift of LIFTS) {
    const p = worldToStation(liftStationFrame(lift, false), x, z);
    const [zx, zy] = PRIORITY_LANE.zone;
    if (Math.hypot(p.x - zx, p.y - zy) < PRIORITY_LANE.radiusM + 1.2) return true;
    // The lane outside the maze's outer wall, up to the pen's gate.
    if (
      p.x > fences.laneWallX &&
      p.x < fences.maze.x0 &&
      p.y > zy - 1 &&
      p.y < PRIORITY_LANE.gate.y1 + 1
    ) {
      return true;
    }
  }
  return false;
}

/** Who teaches which lesson (game/Lesson.ts ids). */
const INSTRUCTOR_OF: Record<string, StaffLook> = {
  fundamentos: 'lia',
  park: 'teo',
  avancado: 'bento',
};

/** Riders per top station already strapping in when the session starts: the
 *  summit is where the player begins, so it gets a few more. */
const TOP_SEED = { summit: 5, other: 2 };

/**
 * Everyone who stands, strolls, queues, rides and gets off on this mountain:
 * the baked static plan (scenery.crowd) with its simulations started. The
 * heavy preparation — placement, hazard rasterisation, corridor cutting —
 * already happened in the bake; this only constructs the live state.
 */
export function mountCrowd(plan: StaticCrowdPlan): CrowdPlan {
  return {
    standers: plan.standers,
    strollers: plan.strollers,
    traffic: plan.traffic.map((layout, i) => new LiftTraffic(layout, 101 + i)),
    departures: plan.departures.map((layout, i) => {
      const top = new LiftDepartures(layout, 211 + i);
      top.seed(layout.liftId === 'summit-express' ? TOP_SEED.summit : TOP_SEED.other);
      return top;
    }),
  };
}

/**
 * Assembles every PinePeak visual behind the renderer's WorldVisuals seam.
 * Each layer is its own module; this file only composes them.
 */
export function buildPinePeakWorld(
  mountain: PinePeakMountain,
  scenery: PinePeakScenery,
  chairCountOf: (liftId: string) => number,
): PinePeakWorldVisuals {
  const root = new THREE.Group();
  root.name = 'pinepeak-world';
  const disposers: Array<() => void> = [];
  const updaters: Array<(camera: THREE.Camera, focus: WorldFocus) => void> = [];

  const terrain = buildPinePeakTerrain(mountain.terrain);
  root.add(terrain.group);
  disposers.push(() => terrain.dispose());
  updaters.push((camera) => terrain.regions.update(camera));

  const forestTrees = scenery.trees;
  let forest = buildForest(forestTrees);
  root.add(forest.group);
  disposers.push(() => forest.dispose());
  updaters.push((camera) => forest.update(camera));

  const berms = buildBerms(scenery.berms, mountain.terrain.heightAt);
  root.add(berms.group);
  disposers.push(() => berms.dispose());

  const beaconVisuals = buildBeacons(scenery.beacons, mountain.terrain.heightAt);
  root.add(beaconVisuals.group);
  disposers.push(() => beaconVisuals.dispose());
  updaters.push(() => beaconVisuals.update());

  const rocks = buildRocks(scenery.rocks);
  root.add(rocks.group);
  disposers.push(() => rocks.dispose());
  updaters.push((camera) => rocks.update(camera));

  const heightAt = mountain.terrain.heightAt;
  const languagePlan = scenery.language;
  const sleds = buildRescueSleds(heightAt);
  root.add(sleds.group);
  disposers.push(() => sleds.dispose());
  let cabins = buildTimingCabins(languagePlan, heightAt);
  root.add(cabins.group);
  disposers.push(() => cabins.dispose());
  const saplings = scenery.nearDetail
    .flat()
    .filter((p) => p.kind === 0)
    .map((p) => ({ x: p.x, y: p.y, z: p.z, scale: p.scale * 0.25 }));
  const foliage = new FoliageContact([...scenery.trees.core, ...saplings]);
  let foliageSounds: FoliageTouch[] = [];
  let village = buildVillage(scenery.village);
  root.add(village.group);
  disposers.push(() => village.dispose());
  updaters.push((camera) => village.regions.update(camera));
  // Shown as low-poly placeholders until the rider GLB lands and the crowd mounts.
  const crowdPlan = mountCrowd(scenery.crowd);
  const life = buildPlazaLife(heightAt, [
    ...crowdPlan.standers,
    ...crowdPlan.strollers.map((s) => ({ x: s.stops[0]!.x, z: s.stops[0]!.z, yaw: 0 })),
    ...crowdPlan.traffic.flatMap((t) =>
      t.queue().map((r) => ({ x: r.x, z: r.z, yaw: Math.atan2(r.dirX, r.dirZ) })),
    ),
  ]);
  root.add(life.group);
  disposers.push(() => life.dispose());
  // The helipad (the helicopter lands on it when its model arrives).
  const helipad = buildHelipad(mountain.helipad);
  root.add(helipad.group);
  updaters.push((camera) => helipad.update(camera));
  disposers.push(() => helipad.dispose());
  // Chimney smoke, window glow, string lights and the ambient props.
  const ambience = buildAmbience(scenery.village, heightAt);
  ambience.bindWindows(village.windowMaterial);
  root.add(ambience.group);
  disposers.push(() => ambience.dispose());
  updaters.push((camera) => ambience.update(camera));
  let crowd: CrowdVisuals | null = null;
  let staffTemplate: THREE.Object3D | null = null;
  let crowdBoard: THREE.Object3D | null = null;
  updaters.push((camera, focus) => crowd?.update(camera, focus));
  disposers.push(() => crowd?.dispose());

  const furniture = buildPisteFurniture(
    mountain.definition,
    mountain.terrain.pisteProfiles,
    mountain.nets,
    heightAt,
  );
  root.add(furniture.group);
  disposers.push(() => furniture.dispose());
  let lastUpdate = performance.now();
  updaters.push(() => {
    const now = performance.now();
    furniture.update(Math.min(0.1, (now - lastUpdate) / 1000));
    lastUpdate = now;
  });

  let nearDetail = buildNearDetail(scenery.nearDetail);
  root.add(nearDetail.group);
  disposers.push(() => nearDetail.dispose());

  const kickers = buildKickers(mountain.kickers, heightAt);
  root.add(kickers.group);
  disposers.push(() => kickers.dispose());
  const jibs = buildJibs(mountain.jibs, heightAt);
  root.add(jibs.group);
  disposers.push(() => jibs.dispose());
  const tokens = buildTokens(mountain.tokens);
  root.add(tokens.group);
  disposers.push(() => tokens.dispose());
  updaters.push(() => tokens.update());
  const instructorMarks = buildInstructorMarks([
    ...mountain.instructors.map((spot) => spot.position),
    mountain.lodgeDoor,
    mountain.guide,
    // Each lift's boarding zone: the side gate is not where a queue forms,
    // so it is pointed out.
    ...mountain.definition.regions
      .filter((region) => region.kind === 'lift-boarding')
      .map((region) => region.position),
  ]);
  root.add(instructorMarks.group);
  disposers.push(() => instructorMarks.dispose());
  updaters.push(() => instructorMarks.update());

  const lifts = new Map<string, LiftChairView>();
  const liftVisuals = new Map<string, PinePeakLiftVisuals>();
  const mountLifts = (library?: PinePeakLibrary): void => {
    for (const lift of mountain.definition.lifts) {
      liftVisuals.get(lift.id)?.dispose();
      const visuals = new PinePeakLiftVisuals(lift, chairCountOf(lift.id), heightAt, library);
      root.add(visuals.group);
      lifts.set(lift.id, visuals);
      liftVisuals.set(lift.id, visuals);
    }
  };
  mountLifts();
  disposers.push(() => {
    for (const visuals of liftVisuals.values()) visuals.dispose();
  });
  // Snowboard racks only exist in the Blender library: mounted on the hot swap.
  let racks: BoardRackVisuals | null = null;
  disposers.push(() => racks?.dispose());
  // Parked snowcats, likewise library-only.
  let cats: SnowcatVisuals | null = null;
  disposers.push(() => cats?.dispose());
  let gunVisuals = buildSnowguns(scenery.snowguns, {});
  root.add(gunVisuals.group);
  updaters.push((camera) => gunVisuals.update(camera));
  disposers.push(() => gunVisuals?.dispose());
  let applied: PinePeakLibrary | null = null;
  let disposed = false;
  // Mountain language (P21): mounts with the Blender park library.
  let language: MountainLanguageVisuals | null = null;
  let records: ((pisteId: string) => number | null) | null = null;
  let lastLanguageMs = performance.now();
  updaters.push((camera) => {
    const now = performance.now();
    language?.update(camera, Math.min(0.2, (now - lastLanguageMs) / 1000));
    lastLanguageMs = now;
  });
  disposers.push(() => language?.dispose());

  return {
    root,
    lifts,
    sceneryStats: () => ({
      forest: forest.stats(),
      snowguns: gunVisuals.stats(),
      village: village.regions.stats(),
      farRanges: terrain.regions.stats(),
    }),
    setCollectedTokens: (ids) => tokens.setCollected(ids),
    setCharacter(template, looks) {
      if (crowd || disposed) return;
      crowd = buildCrowd(
        template,
        crowdPlan,
        heightAt,
        (id) => liftVisuals.get(id) ?? null,
        looks ?? null,
      );
      if (crowdBoard) crowd.setBoardModel(crowdBoard);
      if (staffTemplate) crowd.setStaff(staffTemplate);
      root.add(crowd.group);
      life.hidePeople();
    },
    setHelicopter(template) {
      if (!disposed) helipad.setModel(template);
    },
    setStaff(template) {
      if (staffTemplate || disposed) return;
      staffTemplate = template;
      crowd?.setStaff(template);
    },
    setBoardModel(board) {
      crowdBoard = board;
      crowd?.setBoardModel(board);
    },
    applyLibrary(library) {
      if (applied === library || disposed) return;
      applied = library;
      gunVisuals?.dispose();
      gunVisuals = buildSnowguns(scenery.snowguns, library.snowguns.templates, (kind) =>
        library.snowguns.load(kind),
      );
      root.add(gunVisuals.group);
      forest.dispose();
      forest = buildForest(forestTrees, {
        near: library.pines,
        lite: library.pineLite ?? undefined,
        mid: library.pineMid,
        far: library.pineFar,
      });
      root.add(forest.group);
      if (library.pineSapling) {
        nearDetail.dispose();
        nearDetail = buildNearDetail(scenery.nearDetail, library.pineSapling);
        root.add(nearDetail.group);
      }
      if (library.buildings.size > 0 || library.villageModels) {
        village.dispose();
        village = buildVillage(scenery.village, library.buildings, library.villageModels);
        root.add(village.group);
        ambience.bindWindows(village.windowMaterial, village.glowMaterial);
      }
      if (library.boardRack) {
        racks?.dispose();
        racks = buildBoardRacks(library.boardRack, heightAt);
        root.add(racks.group);
      }
      if (library.snowcat) {
        cats?.dispose();
        cats = buildSnowcats(library.snowcat, heightAt);
        root.add(cats.group);
      }
      ambience.applyLibrary(library);
      mountLifts(library);
      if (library.park) {
        language?.dispose();
        language = buildMountainLanguage(
          languagePlan.filter((p) => p.kind !== 'timingHut'),
          library.park,
          heightAt,
        );
        root.add(language.group);
        furniture.hideGates();
        if (records) language.setRecords(records);
        if (library.park.timingCabin) {
          cabins.dispose();
          cabins = buildTimingCabins(languagePlan, heightAt, {
            geometry: library.park.timingCabin,
            material: generatedMaterial(),
          });
          root.add(cabins.group);
        }
      }
    },
    setPisteRecords(best) {
      records = best;
      language?.setRecords(best);
    },
    // Core footprint + headroom above the summit (derived, never duplicated).
    bounds: { ...CORE_BOUNDS, minY: 0, maxY: SUMMIT_Y + 60 },
    drainFoliageTouches() {
      const touches = foliageSounds;
      foliageSounds = [];
      return touches;
    },
    update(camera, focus) {
      const touches = foliage.update(focus, performance.now() / 1000);
      foliageSounds.push(...touches);
      if (foliageSounds.length > 8) foliageSounds = foliageSounds.slice(-8);
      forest.touch(touches);
      nearDetail.touch(touches);
      nearDetail.update(performance.now() / 1000);
      for (const u of updaters) u(camera, focus);
    },
    cheer(x, z, size) {
      crowd?.cheer(x, z, size);
    },
    dispose() {
      disposed = true;
      for (const d of disposers) d();
      root.removeFromParent();
    },
  };
}
