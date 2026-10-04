import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { LiftDefinition } from '../../../simulation/mountain/MountainDefinition';
import type { ChairPose } from '../../../simulation/mountain/LiftSystem';
import { towerIndicesAlong } from '../../../simulation/mountain/LiftPath';
import { LIFT_CABLE_GAP_M, LiftLoop, type LoopSample } from '../../../simulation/mountain/LiftLoop';
import { arcToPhase, type DetachProfile } from '../../../simulation/mountain/detachProfile';
import { bakeTemplate, type PinePeakLibrary, type TemplateExtra } from './pinepeakLibrary';
import { liftStationPlacements, STATION_SIGN_PIVOT } from './pinepeakStations';

/**
 * PinePeak chairlift visuals. The rope is ONE closed loop (LiftLoop, shared
 * with the simulation): the up line is the sim path (the rider sits on it),
 * the return rope runs parallel 5.2 m to its return side, and both wrap the
 * bullwheels at the stations (half circle, radius 2.6 m, hub 12 m past the
 * loading/unloading point). Every chair — up, over the wheel, down, round the
 * bottom wheel — is a simulated chair with the pose the simulation gives it;
 * towers stand between both lines. Stations: concrete deck + grey bullwheel
 * housing with an orange band (trail-map reference).
 *
 * With the Blender library (pinepeakLibrary) the chair, tower heads and
 * terminals are the authored models (LIFT_STATION_BASE at the bottom,
 * LIFT_STATION_TOP at the top — or the older LIFT_STATION / LIFT_TERMINAL —
 * placed by pinepeakStations.ts); the bullwheels spin at rope speed and chairs
 * swing gently about their grip. Without it, the procedural pieces below
 * stand in (same frames, same rope geometry).
 */

export const CABLE_GAP_M = LIFT_CABLE_GAP_M;
/** Haul rope radius (a 45 mm rope reads as a line beyond ~150 m). */
const ROPE_RADIUS_M = 0.045;
/** Crossarm/column top above the cable at a tower (template frame). */
const TOWER_HEAD_TOP = 1.3;
/** Grip on the cable, chair frame (seat origin, faces −Z). */
const GRIP_LOCAL = new THREE.Vector3(0, 2.3, 0.35);
/** Where the rope runs through the grip, above the chair's origin
 *  (lift_chair.CABLE_Z; on level rope this is the simulated seat drop). */
const CHAIR_ROPE_M = 2.25;
/** The station sign's own pivot, in template coordinates (pinepeakStations). */
const SIGN_PIVOT_VEC = new THREE.Vector3(...STATION_SIGN_PIVOT);
/** Identity rotation, for hanging a local correction off a station matrix. */
const IDENTITY_Q = new THREE.Quaternion();
/** Pendulum sway amplitude (rad) and angular rates (rad/s). */
const SWAY_PITCH = 0.045;
const SWAY_ROLL = 0.025;
/** Beyond this distance chairs freeze (no per-frame upload). */
export const PINEPEAK_CHAIR_SYNC_DIST_M = 1400;
/** Chairs past this distance from the rider draw as the box stand-in: a
 *  ~1.5k-triangle chair is a handful of pixels there, and a lift carries a
 *  hundred of them through both the colour and the shadow pass. */
const CHAIR_DETAIL_M = 170;
/** The restraint bar's hinge, chair frame (lift_chair.BAR_PIVOT_*), and how
 *  far it swings up (rad): the foot plates end up over a standing rider's
 *  head, under the rope. */
const CHAIR_BAR_PIVOT = new THREE.Vector3(0, 1.3, 0.42);
const CHAIR_BAR_UP_RAD = (80 * Math.PI) / 180;
const AXIS_X = new THREE.Vector3(1, 0, 0);
/** The bar is up through the stations: it starts lifting this far before a
 *  station's loading / unloading point and is up this far before it (m of
 *  rope); it comes down between these two distances after it. */
const BAR_OPENS_FROM_M = 30;
const BAR_OPEN_BY_M = 16;
const BAR_CLOSES_FROM_M = 9;
const BAR_CLOSED_BY_M = 24;
/** The top bar stays up round the wheel: this much further (m). */
const BAR_TOP_HOLD_M = 8;

/**
 * How far up the restraint bar of a chair is (0 down … 1 up) at `arc` of the
 * rope loop: down on the line, both ways; up from before the top station,
 * round its wheel, until the chair is on its way back down; and up again from
 * before the bottom station until the riders it took on are clear of it.
 */
export function chairBarOpen(arc: number, lineLength: number, totalLength: number): number {
  const ramp = (x: number, a: number, b: number): number => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  // Leaving the bottom: down once clear of the station.
  const leaving = 1 - ramp(arc, BAR_CLOSES_FROM_M, BAR_CLOSED_BY_M);
  // The top station: up before it, down again on the way out of it.
  const top =
    ramp(arc, lineLength - BAR_OPENS_FROM_M, lineLength - BAR_OPEN_BY_M) *
    (1 -
      ramp(
        arc,
        lineLength + BAR_TOP_HOLD_M + BAR_CLOSES_FROM_M,
        lineLength + BAR_TOP_HOLD_M + BAR_CLOSED_BY_M,
      ));
  // Coming back into the bottom station.
  const arriving = ramp(arc, totalLength - BAR_OPENS_FROM_M, totalLength - BAR_OPEN_BY_M);
  return Math.max(leaving, top, arriving);
}

function chairGeometry(): { geometry: THREE.BufferGeometry; materials: THREE.Material[] } {
  const parts: THREE.BufferGeometry[] = [];
  const hanger = new THREE.CylinderGeometry(0.06, 0.06, 2.1, 6);
  hanger.translate(0, 1.2, 0.35);
  const grip = new THREE.BoxGeometry(0.45, 0.35, 0.3);
  grip.translate(0, 2.3, 0.35);
  const bar = new THREE.BoxGeometry(2.3, 0.08, 0.08);
  bar.translate(0, 0.62, -0.35);
  parts.push(hanger, grip, bar);
  const seat = new THREE.BoxGeometry(2.3, 0.16, 0.62);
  seat.translate(0, 0.08, 0.02);
  const back = new THREE.BoxGeometry(2.3, 0.72, 0.12);
  back.rotateX(-0.12);
  back.translate(0, 0.5, 0.36);
  const armL = new THREE.BoxGeometry(0.09, 0.4, 0.55);
  armL.translate(-1.15, 0.3, 0.05);
  const armR = armL.clone();
  armR.translate(2.3, 0, 0);
  const merged = mergeGeometries([...parts, seat, back, armL, armR], true)!;
  for (const g of [hanger, grip, bar, seat, back, armL, armR]) g.dispose();
  const dark = new THREE.MeshStandardMaterial({ color: 0x2a2e35, roughness: 0.55, metalness: 0.4 });
  const red = new THREE.MeshStandardMaterial({ color: 0xd8382b, roughness: 0.5 });
  return { geometry: merged, materials: [dark, dark, dark, red, red, red, red] };
}

export class PinePeakLiftVisuals {
  readonly group = new THREE.Group();
  readonly centroid = new THREE.Vector3();
  /** Chair sync gate (Renderer stays map-agnostic; see LiftChairView). */
  readonly syncRadiusM = PINEPEAK_CHAIR_SYNC_DIST_M;
  private readonly loop: LiftLoop;
  /** Every chair, on the one loop (simulation poses, same order/count). */
  private readonly chairs: THREE.InstancedMesh;
  /** The near chairs' restraint bars (null: the bar is part of the chair). */
  private readonly bars: THREE.InstancedMesh | null = null;
  private readonly barMatrix = new THREE.Matrix4();
  private readonly barLocal = new THREE.Matrix4();
  private readonly barTurn = new THREE.Quaternion();
  private readonly barAt = new THREE.Vector3();
  /** Chairs beyond CHAIR_DETAIL_M: same geometry, one flat material. */
  private readonly farChairs: THREE.InstancedMesh;
  /** World matrix of every chair by simulation index (crowd seats read it;
   *  the two instanced meshes hold compacted near/far subsets). */
  private readonly chairWorld: Float32Array;
  /** Spinning bullwheels (library only): rotation follows the rope phase. */
  private readonly bullwheels: THREE.Mesh[] = [];
  private lastPhase = Number.NaN;
  /** Poses of the last sync and how many syncs there were (crowd feed). */
  private lastPoses: readonly ChairPose[] | null = null;
  private syncs = 0;
  private readonly profile: DetachProfile;
  private wheelPhase = 0;
  private readonly swayQ = new THREE.Quaternion();
  private readonly yawQ = new THREE.Quaternion();
  private readonly swayEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly pivot = new THREE.Vector3();
  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly one = new THREE.Vector3(1, 1, 1);
  private readonly pos = new THREE.Vector3();
  private readonly sample: LoopSample = { x: 0, y: 0, z: 0, yaw: 0 };

  constructor(
    private readonly lift: LiftDefinition,
    chairCount: number,
    groundY: (x: number, z: number) => number,
    library?: PinePeakLibrary,
  ) {
    this.group.name = `lift-${lift.id}`;
    const side = lift.returnSide ?? 1;
    this.loop = new LiftLoop(lift.path, side);
    this.profile = this.loop.detachProfile();
    const pts = lift.path;
    for (const p of pts) this.centroid.add(new THREE.Vector3(p.x, p.y, p.z));
    this.centroid.divideScalar(pts.length);

    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const { lx: leftX, lz: leftZ } = this.loop.frame;
    // Yaw of the line (bottom → top); the return side is `side` × left of it.
    const yaw = Math.atan2(last.x - first.x, last.z - first.z);

    const steel = new THREE.MeshStandardMaterial({
      color: 0x4a5058,
      roughness: 0.5,
      metalness: 0.45,
    });
    const orange = new THREE.MeshStandardMaterial({ color: 0xf06a1f, roughness: 0.6 });
    const concrete = new THREE.MeshStandardMaterial({ color: 0xa7abb2, roughness: 0.9 });
    const housing = new THREE.MeshStandardMaterial({
      color: 0x8b9199,
      roughness: 0.45,
      metalness: 0.35,
    });
    const cableMat = new THREE.LineBasicMaterial({ color: 0x1b1d21 });
    const ropeMat = new THREE.MeshStandardMaterial({
      color: 0x2a2d33,
      roughness: 0.45,
      metalness: 0.6,
    });
    this.disposables.push(steel, orange, concrete, housing, cableMat, ropeMat);

    // --- cables (up + return) ---
    // The rope IS the simulated path: the chairs' grips ride it, so it is
    // drawn point for point where they pass (straight from tower to tower).
    // A drawn sag would leave every chair hanging in the air mid-span.
    const towerIdx = towerIndicesAlong(pts.length);
    for (const lateral of [0, 1]) {
      this.addRope(
        pts.map(
          (p) =>
            new THREE.Vector3(
              p.x + leftX * CABLE_GAP_M * lateral,
              p.y,
              p.z + leftZ * CABLE_GAP_M * lateral,
            ),
        ),
        cableMat,
        ropeMat,
      );
    }

    // --- towers between the cables ---
    const slots: Record<
      'steel' | 'orange' | 'concrete' | 'housing' | 'snow',
      THREE.BufferGeometry[]
    > = {
      steel: [],
      orange: [],
      concrete: [],
      housing: [],
      snow: [],
    };
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
    const put = (
      slot: keyof typeof slots,
      g: THREE.BufferGeometry,
      x: number,
      y: number,
      z: number,
    ): void => {
      m.compose(new THREE.Vector3(x, y, z), q, this.one);
      slots[slot].push(g.clone().applyMatrix4(m));
    };
    const cx = leftX * CABLE_GAP_M * 0.5;
    const cz = leftZ * CABLE_GAP_M * 0.5;
    const headMatrices: THREE.Matrix4[] = [];
    /** Trunk shared by both tower styles: steel column, orange base and
     *  concrete foot. Returns the column height, or 0 when the tower would
     *  be a stub (< 1 m of ground clearance). */
    const towerTrunk = (tx: number, tz: number, ground: number, topY: number): number => {
      const colH = topY - ground;
      if (colH < 1) return 0;
      const column = new THREE.CylinderGeometry(0.34, 0.5, colH, 8);
      put('steel', column, tx, ground + colH / 2, tz);
      column.dispose();
      const base = new THREE.CylinderGeometry(0.62, 0.62, 2.2, 8);
      put('orange', base, tx, ground + 1.1, tz);
      base.dispose();
      const foot = new THREE.BoxGeometry(1.8, 0.6, 1.8);
      put('concrete', foot, tx, ground + 0.2, tz);
      foot.dispose();
      return colH;
    };
    /** Service ladder on the downhill face of a `colH` tall trunk. */
    const towerLadder = (tx: number, tz: number, ground: number, colH: number): void => {
      const railH = colH - 2.6;
      if (railH <= 1) return;
      const rungs: THREE.BufferGeometry[] = [];
      for (const rx of [-0.2, 0.2]) {
        const rail = new THREE.BoxGeometry(0.05, railH, 0.05);
        rail.translate(rx, 2.4 + railH / 2, -0.62);
        rungs.push(rail);
      }
      for (let y = 2.6; y < 2.4 + railH; y += 0.4) {
        const rung = new THREE.BoxGeometry(0.42, 0.035, 0.035);
        rung.translate(0, y, -0.62);
        rungs.push(rung);
      }
      const ladder = mergeGeometries(rungs)!;
      for (const g of rungs) g.dispose();
      put('steel', ladder, tx, ground, tz);
      ladder.dispose();
    };
    for (const idx of towerIdx) {
      const p = pts[idx]!;
      const tx = p.x + cx;
      const tz = p.z + cz;
      const ground = groundY(tx, tz);
      if (library) {
        // Authored head sits on the cables; the column runs up into it.
        const colH = towerTrunk(tx, tz, ground, p.y + TOWER_HEAD_TOP);
        if (colH === 0) continue;
        towerLadder(tx, tz, ground, colH);
        headMatrices.push(new THREE.Matrix4().compose(new THREE.Vector3(tx, p.y, tz), q, this.one));
        continue;
      }
      const top = p.y + 0.5;
      if (towerTrunk(tx, tz, ground, top) === 0) continue;
      // Crossarm spanning both cables + sheave trains.
      const arm = new THREE.BoxGeometry(CABLE_GAP_M + 1.6, 0.34, 0.34);
      put('steel', arm, tx, top + 0.2, tz);
      arm.dispose();
      for (const side of [-0.5, 0.5]) {
        const train = new THREE.BoxGeometry(0.22, 0.3, 2.6);
        const sx = tx + leftX * CABLE_GAP_M * side;
        const sz = tz + leftZ * CABLE_GAP_M * side;
        put('steel', train, sx, top - 0.05, sz);
        train.dispose();
      }
    }

    // --- stations ---
    /** Legacy LIFT_TERMINAL / procedural housing for one station end — the
     *  fallback when the authored station variants are missing: concrete
     *  deck, four bullwheel legs, the head (authored terminal or procedural
     *  housing boxes), the spinning wheel and the operator's hut. */
    const mountStationFallback = (
      station: { x: number; y: number; z: number },
      isTop: boolean,
    ): void => {
      const sx = station.x + cx;
      const sz = station.z + cz;
      const ground = groundY(sx, sz);
      const deck = new THREE.BoxGeometry(11, 0.3, 14);
      put('concrete', deck, sx, ground + 0.05, sz);
      deck.dispose();
      // Bullwheel housing sits BEHIND the loading point (beyond the top
      // exit): the rider — and the chase camera — stay in open air.
      const along = isTop ? 12 : -12;
      const hx = sx + Math.sin(yaw) * along;
      const hz = sz + Math.cos(yaw) * along;
      const hGround = groundY(hx, hz);
      const hy = Math.max(station.y, hGround + 3) + 1.6;
      // Bullwheel hub: where both rope loops meet (± half gap across).
      const hubY = hy + 0.6;
      const legTop = library ? hubY + 0.9 : hy;
      const legs = new THREE.BoxGeometry(0.9, legTop - hGround, 0.9);
      for (const lz of [-3, 3]) {
        for (const lx of [-2.8, 2.8]) {
          const lxw = hx + Math.cos(yaw) * lx + Math.sin(yaw) * lz;
          const lzw = hz - Math.sin(yaw) * lx + Math.cos(yaw) * lz;
          put('steel', legs, lxw, hGround + (legTop - hGround) / 2, lzw);
        }
      }
      legs.dispose();
      if (library) {
        // Terminal nose (template −Z) points at the loading point: the bottom
        // station looks uphill, the top one downhill.
        const faceYaw = isTop ? yaw : yaw + Math.PI;
        const tq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, faceYaw, 0));
        const hub = new THREE.Vector3(hx, hubY, hz);
        for (const mesh of bakeTemplate(library.terminal, [
          new THREE.Matrix4().compose(hub, tq, this.one),
        ])) {
          this.group.add(mesh);
          this.disposables.push(mesh.geometry);
        }
        const wheel = new THREE.Mesh(library.bullwheel.geometry, library.bullwheel.materials);
        wheel.position.copy(hub);
        wheel.castShadow = true;
        this.group.add(wheel);
        this.bullwheels.push(wheel);
      }
      if (!library) {
        const bodyGeo = new THREE.BoxGeometry(CABLE_GAP_M + 4, 2.4, 9);
        const band = new THREE.BoxGeometry(CABLE_GAP_M + 4.1, 0.5, 9.1);
        const cap = new THREE.BoxGeometry(CABLE_GAP_M + 4.6, 0.5, 9.6);
        put('housing', bodyGeo, hx, hy + 1.2, hz);
        put('orange', band, hx, hy + 0.3, hz);
        put('snow', cap, hx, hy + 2.6, hz);
        bodyGeo.dispose();
        band.dispose();
        cap.dispose();
      }
      // Operator hut.
      const hut = new THREE.BoxGeometry(3.2, 2.8, 3.2);
      const hutX = sx + Math.cos(yaw) * 7.5;
      const hutZ = sz - Math.sin(yaw) * 7.5;
      put('concrete', hut, hutX, groundY(hutX, hutZ) + 1.4, hutZ);
      hut.dispose();
      const hutRoof = new THREE.BoxGeometry(3.8, 0.35, 3.8);
      put('orange', hutRoof, hutX, groundY(hutX, hutZ) + 2.95, hutZ);
      hutRoof.dispose();
    };
    const placements = library?.station ? liftStationPlacements(lift, CABLE_GAP_M) : null;
    for (const [station, isTop] of [
      [first, false],
      [last, true],
    ] as const) {
      const placement = placements?.[isTop ? 1 : 0];
      const variant = library?.station
        ? isTop
          ? library.station.top
          : library.station.base
        : null;
      if (variant && placement) {
        // Authored terminal: it brings its own apron, piers, cabin and
        // wheel well, and its hub sits at the rope's height at the loading
        // point, so the rope into the wheel runs level. A lift whose return
        // rope runs to the right gets the template mirrored across X.
        const rq = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, placement.faceYaw, 0));
        const scale = new THREE.Vector3(placement.mirror, 1, 1);
        const stationMatrix = new THREE.Matrix4().compose(placement.root, rq, scale);
        // The LOAD/UNLOAD board is the one piece of modelled text in the
        // template, and mirroring the station would read it backwards. It
        // ships as its own node pivoted on the centre of the plate, so undo
        // the mirror about that pivot: the plate is symmetric about it and
        // does not move on the facade, and the letters read the right way
        // round. Both matrices carry the same ±X, so the product keeps a
        // positive determinant and no triangle winding is flipped. The board
        // rides in the body's own material groups, so it costs no draw call.
        const extras: TemplateExtra[] = (variant.sign?.geometries ?? []).map((geometry, i) => ({
          materialIndex: variant.sign!.slots[i]!,
          geometry,
          matrix: stationMatrix
            .clone()
            .multiply(new THREE.Matrix4().compose(SIGN_PIVOT_VEC, IDENTITY_Q, scale)),
        }));
        // The side gate is not text: it mirrors with the station.
        (variant.gate?.geometries ?? []).forEach((geometry, i) =>
          extras.push({
            materialIndex: variant.gate!.slots[i]!,
            geometry,
            matrix: stationMatrix,
          }),
        );
        for (const mesh of bakeTemplate(variant.body, [stationMatrix], extras)) {
          this.group.add(mesh);
          this.disposables.push(mesh.geometry);
        }
        const wheel = new THREE.Mesh(variant.wheel.geometry, variant.wheel.materials);
        wheel.position.copy(placement.hub);
        wheel.castShadow = true;
        this.group.add(wheel);
        this.bullwheels.push(wheel);
        continue;
      }
      mountStationFallback(station, isTop);
    }

    // Rope round each bullwheel: level run-out to the hub, half circle
    // (radius 2.6 m), level run back — the same loop the chairs ride.
    const { breaks, totalLength } = this.loop;
    this.addRope(this.ropeAlong(breaks[0]!, breaks[3]!), cableMat, ropeMat);
    this.addRope(this.ropeAlong(breaks[4]!, totalLength), cableMat, ropeMat);

    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf2f6fb, roughness: 0.85 });
    this.disposables.push(snowMat);
    const matFor = { steel, orange, concrete, housing, snow: snowMat } as const;
    for (const slot of ['steel', 'orange', 'concrete', 'housing', 'snow'] as const) {
      if (slots[slot].length === 0) continue;
      const merged = mergeGeometries(slots[slot]);
      for (const g of slots[slot]) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, matFor[slot]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.disposables.push(merged);
    }

    if (library) {
      for (const mesh of bakeTemplate(library.towerHead, headMatrices)) {
        this.group.add(mesh);
        this.disposables.push(mesh.geometry);
      }
    }

    // Library chair is owned by the library (shared by every lift).
    const chair = library ? library.chair : chairGeometry();
    if (!library) this.disposables.push(chair.geometry, ...chair.materials);
    this.chairs = new THREE.InstancedMesh(chair.geometry, chair.materials, chairCount);
    this.chairs.count = 0;
    this.chairs.castShadow = true;
    this.chairs.frustumCulled = false;
    this.group.add(this.chairs);
    if (library?.chairBar) {
      this.bars = new THREE.InstancedMesh(
        library.chairBar.geometry,
        library.chairBar.materials,
        chairCount,
      );
      this.bars.count = 0;
      this.bars.castShadow = true;
      this.bars.frustumCulled = false;
      this.group.add(this.bars);
    }

    // Far chairs: the SAME geometry as the near ones over one flat material
    // — no per-group draws past the detail band, and the silhouette never
    // pops between authored and procedural models.
    const farMaterial = new THREE.MeshStandardMaterial({
      color: 0x2a2e35,
      roughness: 0.55,
      metalness: 0.4,
    });
    this.disposables.push(farMaterial);
    this.farChairs = new THREE.InstancedMesh(chair.geometry, farMaterial, chairCount);
    this.farChairs.count = 0;
    this.farChairs.frustumCulled = false;
    this.group.add(this.farChairs);
    this.chairWorld = new Float32Array(chairCount * 16);
  }

  /** Polyline of the rope loop between two arcs (arcs sampled every ~0.6 m). */
  private ropeAlong(a0: number, a1: number): THREE.Vector3[] {
    const n = Math.max(2, Math.ceil((a1 - a0) / 0.6));
    const out: THREE.Vector3[] = [];
    for (let i = 0; i <= n; i++) {
      const p = this.loop.poseAt(a0 + ((a1 - a0) * i) / n, this.sample);
      out.push(new THREE.Vector3(p.x, p.y, p.z));
    }
    return out;
  }

  /** A rope as a thin line (reads at any distance) plus a shaded tube
   *  (reads up close, catches the sun). */
  private addRope(points: THREE.Vector3[], lineMat: THREE.Material, tubeMat: THREE.Material): void {
    const line = new THREE.BufferGeometry().setFromPoints(points);
    this.group.add(new THREE.Line(line, lineMat));
    this.disposables.push(line);
    const path = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 0; i < points.length - 1; i++) {
      path.add(new THREE.LineCurve3(points[i]!, points[i + 1]!));
    }
    const tube = new THREE.TubeGeometry(path, Math.max(1, points.length - 1), ROPE_RADIUS_M, 5);
    tube.deleteAttribute('uv');
    const mesh = new THREE.Mesh(tube, tubeMat);
    mesh.castShadow = true;
    this.group.add(mesh);
    this.disposables.push(tube);
  }

  /**
   * Syncs the chairs to the simulation poses (every chair is a simulated,
   * boardable chair on the one rope loop) and spins the bullwheels by the
   * rope distance travelled since the last sync.
   */
  update(poses: readonly ChairPose[], eye?: { x: number; z: number }): void {
    const n = Math.min(poses.length, this.chairs.instanceMatrix.count);
    if (n === 0) return;
    let near = 0;
    let far = 0;
    this.lastPoses = poses;
    this.syncs++;
    const t = performance.now() / 1000;
    for (let i = 0; i < n; i++) {
      const pose = poses[i]!;
      // Chair faces −Z locally; θ = −yaw aligns it with the travel heading.
      this.euler.set(0, -pose.yaw, 0);
      // The chair hangs plumb from its grip, which sits a little behind the
      // seat: on a climb the rope is lower there, so the chair hangs from the
      // rope at the GRIP, not at the seat.
      const rope = this.loop.poseAt(pose.arc - GRIP_LOCAL.z, this.sample).y;
      this.pos.set(pose.position.x, rope - CHAIR_ROPE_M, pose.position.z);
      this.composeChair(t, i * 1.7);
      this.matrix.toArray(this.chairWorld, i * 16);
      const detailed =
        !eye ||
        (pose.position.x - eye.x) ** 2 + (pose.position.z - eye.z) ** 2 <
          CHAIR_DETAIL_M * CHAIR_DETAIL_M;
      if (detailed) {
        if (this.bars) {
          // The bar turns about its hinge: T(p) · Rx(θ) · T(−p), chair frame.
          const up =
            chairBarOpen(pose.arc, this.loop.lineLength, this.loop.totalLength) * CHAIR_BAR_UP_RAD;
          this.barTurn.setFromAxisAngle(AXIS_X, up);
          this.barAt.copy(CHAIR_BAR_PIVOT).applyQuaternion(this.barTurn).negate();
          this.barAt.add(CHAIR_BAR_PIVOT);
          this.barLocal.compose(this.barAt, this.barTurn, this.one);
          this.bars.setMatrixAt(near, this.barMatrix.multiplyMatrices(this.matrix, this.barLocal));
        }
        this.chairs.setMatrixAt(near++, this.matrix);
      } else this.farChairs.setMatrixAt(far++, this.matrix);
    }
    if (this.bars) {
      this.bars.count = near;
      this.bars.instanceMatrix.needsUpdate = true;
    }
    this.chairs.count = near;
    this.farChairs.count = far;
    this.chairs.instanceMatrix.needsUpdate = true;
    this.farChairs.instanceMatrix.needsUpdate = true;

    // Bullwheels turn with the ROPE: rope phase (cable distance), not chair
    // arc — chairs crawl through the terminals, the rope never does.
    const phase = arcToPhase(poses[0]!.arc, this.profile);
    const P = this.profile.phaseLength;
    if (!Number.isNaN(this.lastPhase)) {
      let d = phase - this.lastPhase;
      if (d < -P / 2) d += P;
      if (d > P / 2) d -= P;
      this.wheelPhase += d;
      const angle = this.loop.bullwheelAngle(this.wheelPhase);
      for (const wheel of this.bullwheels) wheel.rotation.y = angle;
    }
    this.lastPhase = phase;
  }

  /** Chair poses of the last sync (null until the first one). */
  poses(): readonly ChairPose[] | null {
    return this.lastPoses;
  }

  /** Changes on every sync: lets a reader tell fresh poses from frozen ones. */
  stamp(): number {
    return this.syncs;
  }

  /** World matrix of chair `index` as drawn, sway included. */
  chairMatrix(index: number, out: THREE.Matrix4): THREE.Matrix4 {
    return out.fromArray(this.chairWorld, index * 16);
  }

  /** Length of the up line and of the whole rope loop (m). */
  get lineLength(): number {
    return this.loop.lineLength;
  }

  get totalLength(): number {
    return this.loop.totalLength;
  }

  /** Composes one chair into this.matrix: yaw from this.euler, a gentle pendulum sway about
   *  the grip (the grip itself stays on the cable). */
  private composeChair(t: number, phase: number): void {
    this.yawQ.setFromEuler(this.euler);
    this.swayEuler.set(
      SWAY_PITCH * Math.sin(t * 1.25 + phase),
      0,
      SWAY_ROLL * Math.sin(t * 0.9 + phase * 1.3),
    );
    this.swayQ.setFromEuler(this.swayEuler);
    this.quat.copy(this.yawQ).multiply(this.swayQ);
    // pos' = pos + yaw·g − (yaw·sway)·g : rotate about the grip, not the seat.
    this.pivot.copy(GRIP_LOCAL).applyQuaternion(this.yawQ);
    this.pos.add(this.pivot);
    this.pivot.copy(GRIP_LOCAL).applyQuaternion(this.quat);
    this.pos.sub(this.pivot);
    this.matrix.compose(this.pos, this.quat, this.one);
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.chairs.dispose();
    this.bars?.dispose();
    this.farChairs.dispose();
    this.group.removeFromParent();
  }
}
