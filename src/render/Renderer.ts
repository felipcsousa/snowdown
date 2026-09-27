import * as THREE from 'three';
import type { SimulationState } from '../simulation/state/SimulationState';
import { lerpVec3 } from '../simulation/state/interpolation';
import type { Vec3 } from '../simulation/state/Vec3';
import type { ChairPose } from '../simulation/mountain/LiftSystem';
import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import type { TerrainGrid } from '../simulation/mountain/TerrainGrid';
import { buildTerrainMesh } from './mountain/TerrainMesh';
import { CHAIR_UPDATE_MAX_DIST_M, LiftVisuals } from './mountain/LiftVisuals';
import { buildSigns } from './mountain/Signs';
import { MountainDebugView } from './mountain/MountainDebugView';
import type { MeshTerrain } from './mountain/MeshTerrain';
import { SnowboarderAvatar } from './objects/SnowboarderAvatar';
import { ChaseCamera, type CollisionProbe } from './cameras/ChaseCamera';
import { DebugGizmos, type DebugGizmoData, type DebugGizmoToggles } from './debug/DebugGizmos';
import { addSky, type Sky } from './SkyDome';
import {
  applyLightingProfile,
  setupLighting,
  sunOffset,
  type LightingProfile,
  type LightingRig,
} from './LightingSetup';
import { DREAM_PRESENTATION, type PresentationProfile } from './presentation';
import { FogRestore } from './fogRestore';
import { updateHorizonMaterials } from './mountain/HorizonMaterial';
import { buildPisteMarkers } from './mountain/PisteMarkers';
import { addCumulusField, type CumulusField } from './mountain/CloudSea';
import { SnowSpray } from './objects/SnowSpray';
import { SnowTrail } from './objects/SnowTrail';
import { RECOVER_ANIM_SEC, SHAKE_ANIM_SEC } from './objects/riderAnimation';
import { PostFX } from './PostFX';
import type { Stance } from './stance';
import { SUN_UNIFORM, timeOfDayFromHash, type TimeOfDay } from './timeOfDay';
import { disposeObject3D } from './disposeObject3D';
import { renderQuality } from './quality';

/** Optional debug visualization payload (gizmos read sim + input state). */
export type DebugFrameData = Omit<DebugGizmoData, 'position'>;

export interface FrameVisuals {
  debug?: DebugFrameData;
}

/** Chair sink of one lift (procedural worlds own their lift visuals).
 *  syncRadiusM: chair poses freeze beyond this distance from the player —
 *  each lift owns its gate (the renderer stays map-agnostic). */
export interface LiftChairView {
  readonly centroid: THREE.Vector3;
  readonly syncRadiusM: number;
  update(poses: readonly ChairPose[]): void;
}

/**
 * A fully-assembled procedural world (PinePeak): the bundle builds every
 * object; the renderer only mounts it, feeds chair poses and calls the
 * per-frame hook (LOD / culling toggles against the active camera).
 */
export interface WorldVisuals {
  readonly root: THREE.Object3D;
  readonly lifts: ReadonlyMap<string, LiftChairView>;
  readonly bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  };
  update?(camera: THREE.Camera): void;
  /** Hides collected pickups (game layer owns the collected set). */
  setCollectedTokens?(ids: ReadonlySet<number>): void;
  /** The skinned rider is ready (its GLB scene, clips on `.animations`):
   *  worlds may populate crowds from it. Called once, whichever lands first. */
  setCharacter?(template: THREE.Object3D): void;
  /** The Blender snowboard deck is ready (crowd boards may use it). */
  setBoardModel?(board: THREE.Object3D): void;
  dispose(): void;
}

/** Presentation-only bank; board frame itself follows the ground normal. */
// r39: 0.62 -> 0.72 rad and full bank at 50° (was 60°) — the reference rider
// carves with ~30° of body lean at mid edge angles; the sim's carve pulses
// peak ~35°, which must read aggressive, not upright.
const MAX_BANK_RAD = 0.72;

/** Adaptive resolution floor (fraction of the native pixel ratio). */
const MIN_RES_SCALE = 0.55;

/** Positive edge loads the +X rail: local Z rotation must be negative. */
function bankingFromEdge(edgeAngleDeg: number, grounded: boolean): number {
  return -THREE.MathUtils.clamp(edgeAngleDeg / 50, -1, 1) * MAX_BANK_RAD * (grounded ? 1 : 0.4);
}

/**
 * Render adapter — the only module of the render layer. Owns the THREE.Scene
 * (sky, lights, terrain, lift, signs, debug view) and draws the interpolated
 * simulation state; owns no authoritative gameplay data (docs/ARCHITECTURE.md).
 */
export class Renderer {
  private collisionProbe: CollisionProbe | null = null;
  private readonly gl: THREE.WebGLRenderer;
  private readonly camera: ChaseCamera;
  private readonly debugGizmos = new DebugGizmos();
  private readonly interpolated: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly seatForward: Vec3 = { x: 0, y: 0, z: -1 };
  private readonly seatRight: Vec3 = { x: 1, y: 0, z: 0 };
  private readonly seatUp: Vec3 = { x: 0, y: 1, z: 0 };
  private readonly resizeObserver: ResizeObserver;
  private containerSize = { width: 1, height: 1 };

  // --- cena ---
  readonly scene = new THREE.Scene();
  private readonly avatar: SnowboarderAvatar;
  private readonly rig: LightingRig;
  private readonly sun: THREE.DirectionalLight;
  private readonly sunOffset = new THREE.Vector3(25, 40, 15);
  private sky: Sky | null = null;
  private terrainMesh: THREE.Mesh | null = null;
  private meshTerrain: MeshTerrain | null = null;
  private horizonMaterials: THREE.ShaderMaterial[] = [];
  private readonly liftVisuals = new Map<string, LiftVisuals>();
  private signsGroup: THREE.Group | null = null;
  private debugView: MountainDebugView | null = null;
  private overviewCamera: THREE.PerspectiveCamera | null = null;
  private overviewEnabled = false;
  /** Idempotent F5 fog save/restore (P12.1 C) — see fogRestore.ts. */
  private readonly fogRestore: FogRestore;
  private pisteMarkers: THREE.Group | null = null;
  private cloudSea: CumulusField | null = null;
  private world: WorldVisuals | null = null;
  private readonly spray = new SnowSpray();
  private readonly sprayOrigin = new THREE.Vector3();
  private postFX: PostFX | null = null;
  private resScale = 1;
  private refreshMs = 1000 / 30;
  private frameEmaMs = 0;
  private adaptFrames = 0;
  private tod: TimeOfDay = timeOfDayFromHash(window.location.hash);
  private lightingProfile: LightingProfile = DREAM_PRESENTATION.lighting;
  /** 0..1 boardslide yaw blend (jib boxes). */
  private slideBlend = 0;
  private fallSide: 'toe' | 'heel' = 'heel';
  private switchRiding = false;
  private switchBlend = 0;
  private landingPulse = 0;
  private readonly sprayOutward = new THREE.Vector3();
  private readonly trail = new SnowTrail();
  /** Skinned rider scene, kept for world crowds (setCharacter). */
  private characterTemplate: THREE.Object3D | null = null;
  /** Blender deck, kept for world crowds (setBoardModel). */
  private boardTemplate: THREE.Object3D | null = null;
  private readonly trailSample = {
    grounded: false,
    point: new THREE.Vector3(),
    normal: new THREE.Vector3(),
    lateral: new THREE.Vector3(),
    speedMs: 0,
    skid: 0,
    brake: 0,
  };
  private readonly sprayVelocity = new THREE.Vector3();

  constructor(private readonly container: HTMLElement) {
    try {
      this.gl = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
      });
    } catch (error) {
      throw new Error('Falha ao criar contexto WebGL2. Verifique a aceleração de hardware.', {
        cause: error,
      });
    }

    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;

    this.gl.domElement.style.display = 'block';
    this.gl.domElement.style.width = '100%';
    this.gl.domElement.style.height = '100%';
    container.appendChild(this.gl.domElement);

    // Cena: céu alpino (domo + env map gerado do gradiente), névoa casada com
    // o horizonte, luzes e exposição vivem em LightingSetup (P12.4) — o
    // renderer só guarda o sol para o follow por quadro. O perfil é o look
    // auditado do dream; o mapa escolhido reaplica o seu no attach.
    this.rig = setupLighting(this.scene, this.gl, DREAM_PRESENTATION.lighting);
    this.sun = this.rig.sun;
    this.fogRestore = new FogRestore(this.rig.fog);

    // Sol no céu NORTE (hemisfério sul — El Colorado/Chile): sombras caem
    // para o sul, legíveis na descida da câmera chase.
    this.sunOffset.copy(sunOffset(DREAM_PRESENTATION.lighting));

    this.sky = addSky(this.scene, this.gl);
    this.scene.add(this.spray.points);
    this.scene.add(this.trail.mesh);

    this.avatar = new SnowboarderAvatar();
    this.scene.add(this.avatar.object);

    this.camera = new ChaseCamera(1);
    this.scene.add(this.debugGizmos.group);

    // Bloom + grade + speed blur; `#low` keeps the direct render path.
    this.postFX = renderQuality() === 'low' ? null : new PostFX(this.gl, this.scene, this.camera.camera);

    this.readContainerSize();
    this.applySize();

    this.resizeObserver = new ResizeObserver(() => {
      this.readContainerSize();
      this.applySize();
    });
    this.resizeObserver.observe(container);
  }

  /** Draw one visual frame between the previous and current sim states. */
  render(
    previous: Readonly<SimulationState>,
    current: Readonly<SimulationState>,
    alpha: number,
    frameDeltaSec: number,
    visuals?: FrameVisuals,
    input?: { brake: number; skate: number; tuck?: number; steer?: number },
  ): void {
    lerpVec3(previous.player.position, current.player.position, alpha, this.interpolated);
    this.adaptResolution(frameDeltaSec);

    const player = current.player;
    // On the chair the board frame is stale (no snowboard physics): pose the
    // rider from the chair heading and sit them down.
    const seated = current.transport.status === 'ON_LIFT';
    if (seated) {
      const yaw = player.yaw;
      this.seatForward.x = Math.sin(yaw);
      this.seatForward.z = -Math.cos(yaw);
      this.seatRight.x = Math.cos(yaw);
      this.seatRight.z = Math.sin(yaw);
    }
    this.avatar.setSeated(seated);
    this.avatar.setPose(
      this.interpolated,
      seated ? this.seatRight : player.boardLateral,
      seated ? this.seatUp : player.boardUp,
      seated ? this.seatForward : player.boardForward,
      // P8: a fallen rider loses banking — the board flattens onto the snow
      // (controlAuthority is 0 while FALLEN, ramps back in RECOVERING).
      bankingFromEdge(player.board.edgeAngleDeg * player.controlAuthority, player.grounded),
      player.board.edgePressure,
      Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z),
      player.grounded,
      player.controlAuthority,
      input,
    );
    // Trick spin (presentation of the TrickSystem state): rotate about the
    // board-up axis; the physical board yaw is untouched.
    if (player.trickSpinRad !== 0) this.avatar.object.rotateY(-player.trickSpinRad);
    // Riding switch (tail-first): the rider turns to face where they go —
    // over a symmetric board this reads as riding forward (hysteresis so a
    // skid through sideways never flickers).
    {
      const hv = Math.hypot(player.velocity.x, player.velocity.z);
      const along =
        (player.velocity.x * player.boardForward.x + player.velocity.z * player.boardForward.z) /
        Math.max(1e-3, hv);
      if (!seated && !player.onFoot && player.grounded && hv > 2) {
        if (along < -0.6) this.switchRiding = true;
        else if (along > 0.2) this.switchRiding = false;
      }
      if (seated || player.onFoot) this.switchRiding = false;
      this.switchBlend += ((this.switchRiding ? 1 : 0) - this.switchBlend) * Math.min(1, frameDeltaSec * 8);
      if (this.switchBlend > 0.001) this.avatar.object.rotateY(Math.PI * this.switchBlend);
      this.avatar.setSwitchRiding(this.switchBlend > 0.5);
    }
    // Flip about the board's lateral axis (+ = backflip: head goes back).
    if (player.trickFlipRad !== 0) this.avatar.object.rotateX(player.trickFlipRad);
    // Boardslide: on a jib the board swings across the box (eased in/out).
    const slideTarget = player.jibSec > 0 ? 1 : 0;
    this.slideBlend += (slideTarget - this.slideBlend) * Math.min(1, frameDeltaSec * 12);
    if (this.slideBlend > 0.001) this.avatar.object.rotateY((Math.PI / 2) * this.slideBlend);
    // Which edge put the rider down (sampled on the fall tick) and a landing
    // absorption pulse sized by the touchdown's vertical speed.
    const prevP = previous.player;
    if (player.condition === 'FALLEN' && prevP.condition !== 'FALLEN') {
      this.fallSide = prevP.board.edgeAngleDeg > 5 ? 'toe' : 'heel';
    }
    if (player.grounded && !prevP.grounded && prevP.airtimeSec > 0.2) {
      this.landingPulse = Math.max(this.landingPulse, Math.min(1, Math.abs(prevP.velocity.y) / 7));
    }
    this.landingPulse = Math.max(0, this.landingPulse - frameDeltaSec * 3.5);
    this.avatar.setAnimState({
      seated,
      condition: player.condition,
      conditionSec: player.conditionSec,
      grounded: player.grounded,
      airtimeSec: player.airtimeSec,
      grabbing: player.trickGrabSec > 0,
      grab: player.trickGrab,
      speedMs: Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z),
      edgeAngleDeg: player.board.edgeAngleDeg,
      edgePressure: player.board.edgePressure,
      brake: input?.brake ?? 0,
      tuck: input?.tuck ?? 0,
      skatePulse: input?.skate ?? 0,
      steer: input?.steer ?? 0,
      fallSide: this.fallSide,
      landing: this.landingPulse,
      onFoot: player.onFoot,
    });
    this.avatar.setOnFoot(player.onFoot);
    this.avatar.updateSkinned(frameDeltaSec);
    this.updateSun(this.interpolated);
    this.camera.update(
      frameDeltaSec,
      {
        position: this.interpolated,
        velocity: player.velocity,
        yaw: player.yaw,
        grounded: player.grounded,
        airtimeSec: player.airtimeSec,
        groundPoint: player.groundPoint,
        edgeAngleDeg: player.board.edgeAngleDeg,
        onLift: current.transport.status === 'ON_LIFT',
        onFoot: player.onFoot,
      },
      this.collisionProbe ?? undefined,
    );

    if (visuals?.debug) {
      this.debugGizmos.update({ position: this.interpolated, ...visuals.debug });
    }

    // Carve spray: powder kicked from the board tail while edging at speed.
    const speed = Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z);
    // Proportional: a flat glide barely dusts, a loaded carve throws a
    // curtain outward, a skid/brake fans a low wide spray.
    const carve = Math.min(1, Math.abs(player.board.edgeAngleDeg) / 50);
    const slide = Math.min(1, Math.max(player.board.skidRatio, input?.brake ?? 0));
    const speedK = Math.min(1, Math.max(0, (speed - 4) / 10));
    const strength =
      player.grounded && !player.onFoot ? speedK * (0.12 + 0.5 * carve + 0.6 * slide) : 0;
    const curtain = player.grounded
      ? speedK * Math.pow(carve, 1.3) * (0.5 + 0.5 * player.board.edgePressure) * (1 - slide)
      : 0;
    if (strength > 0.02) {
      this.avatar.getSprayOrigin(this.sprayOrigin);
      this.sprayVelocity.set(player.velocity.x, player.velocity.y, player.velocity.z);
      // Positive edge = toe edge down (+lateral): snow flies to the heel side.
      const side = -Math.sign(player.board.edgeAngleDeg);
      this.sprayOutward.set(player.boardLateral.x * side, 0, player.boardLateral.z * side).normalize();
      this.spray.update(frameDeltaSec, {
        origin: this.sprayOrigin,
        velocity: this.sprayVelocity,
        strength: Math.min(1, strength),
        curtain,
        outward: this.sprayOutward,
      });
    } else if (
      player.condition === 'RECOVERING' &&
      player.conditionSec > RECOVER_ANIM_SEC &&
      player.conditionSec < RECOVER_ANIM_SEC + SHAKE_ANIM_SEC * 0.9
    ) {
      // Shaking the snow off: small puffs thrown from the body.
      this.sprayOrigin.set(this.interpolated.x, this.interpolated.y + 0.1, this.interpolated.z);
      this.sprayVelocity.set(0, 0, 0);
      this.spray.update(frameDeltaSec, { origin: this.sprayOrigin, velocity: this.sprayVelocity, strength: 0.35 });
    } else {
      this.spray.update(frameDeltaSec, null);
    }

    // Board track: contact point shifted by the interpolation offset so the
    // ribbon ends under the drawn board, not one tick ahead of it.
    const ts = this.trailSample;
    ts.grounded = player.grounded && !seated && !player.onFoot;
    ts.point.set(
      player.groundPoint.x + this.interpolated.x - player.position.x,
      player.groundPoint.y + this.interpolated.y - player.position.y,
      player.groundPoint.z + this.interpolated.z - player.position.z,
    );
    ts.normal.set(player.groundNormal.x, player.groundNormal.y, player.groundNormal.z);
    ts.lateral.set(player.boardLateral.x, player.boardLateral.y, player.boardLateral.z);
    ts.speedMs = speed;
    ts.skid = player.board.skidRatio;
    // A sliding body gouges the widest mark of all.
    ts.brake = player.condition === 'FALLEN' ? 1 : (input?.brake ?? 0);
    this.trail.update(frameDeltaSec, ts);

    const camera =
      this.overviewEnabled && this.overviewCamera ? this.overviewCamera : this.camera.camera;
    const elapsed = performance.now() / 1000;
    this.sky?.follow(camera, elapsed);
    updateHorizonMaterials(this.horizonMaterials, camera);
    this.world?.update?.(camera);
    if (this.postFX) {
      // Overview/debug cameras get the grade but never the speed blur.
      const blurSpeed = camera === this.camera.camera ? speed * 3.6 : 0;
      this.postFX.render(camera, frameDeltaSec, blurSpeed);
    } else {
      this.gl.render(this.scene, camera);
    }
  }

  /** Forwards the collected-token set to the world visuals (if any). */
  setCollectedTokens(ids: ReadonlySet<number>): void {
    this.world?.setCollectedTokens?.(ids);
  }

  /** Current time-of-day preset (sky, sun, fill, fog, exposure). */
  get timeOfDay(): TimeOfDay {
    return this.tod;
  }

  /**
   * Time of day on top of the mountain's lighting profile: the preset tints
   * and re-aims the sun, recolours sky/fog/fill and scales exposure. The
   * shared SUN_UNIFORM carries the direction to the snow glints.
   */
  setTimeOfDay(tod: TimeOfDay): void {
    this.tod = tod;
    const profile = this.lightingProfile;
    this.sky?.setColors(tod.zenith, tod.mid, tod.horizon, tod.sunDir);
    SUN_UNIFORM.value.copy(tod.sunDir);
    this.sunOffset.copy(tod.sunDir).multiplyScalar(profile.sunDistanceM);
    this.sun.color.setHex(tod.sunColor);
    this.sun.intensity = profile.sun.intensity * tod.sunScale;
    this.rig.hemisphere.color.setHex(tod.hemiSky);
    this.rig.hemisphere.groundColor.setHex(tod.hemiGround);
    this.rig.hemisphere.intensity = profile.hemisphere.intensity * tod.hemiScale;
    this.rig.fog.color.setHex(tod.horizon);
    this.gl.toneMappingExposure = profile.exposure * tod.exposureScale;
  }

  /** Applies a mountain's presentation profile (lighting + chase framing).
   *  Called by the chosen bundle on attach; the default rig is the audited
   *  dream look — a map that needs its own carries its profile instead of
   *  overriding the shared tuning. */
  applyPresentation(profile: PresentationProfile): void {
    applyLightingProfile(this.gl, this.scene, this.rig, profile.lighting);
    this.sunOffset.copy(sunOffset(profile.lighting));
    this.camera.setFraming(profile.camera);
    this.lightingProfile = profile.lighting;
    this.setTimeOfDay(this.tod);
  }

  /** Camera currently rendering the frame (chase or F5 overview) — diagnostics
   *  only (P12.5 motion audit; the HUD camera row reads cameraInfo). */
  get activeCamera(): THREE.PerspectiveCamera {
    return this.overviewEnabled && this.overviewCamera ? this.overviewCamera : this.camera.camera;
  }

  /** Backing canvas — diagnostics capture (P12.5 motion audit video). */
  get canvas(): HTMLCanvasElement {
    return this.gl.domElement;
  }

  /** Swaps the primitive rider for the loaded GLB character (low-poly pass). */
  setCharacterModel(model: THREE.Object3D, opts?: { preStanced?: boolean; skinned?: boolean }): void {
    if (opts?.skinned) {
      this.avatar.attachSkinnedModel(model);
      this.characterTemplate = model;
      this.world?.setCharacter?.(model);
    } else {
      this.avatar.attachModel(model, opts);
    }
  }

  /** Blender snowboard for the rider (deck + binding templates). */
  setBoardModel(board: THREE.Object3D, binding: THREE.Object3D): void {
    this.avatar.setBoardModel(board, binding);
    this.boardTemplate = board;
    this.world?.setBoardModel?.(board);
  }

  /** Camera heading (rad): the frame on-foot WASD is relative to. */
  cameraYaw(): number {
    return this.camera.headingYaw;
  }

  /** Front foot (regular / goofy) — presentation only. */
  setStance(stance: Stance): void {
    this.avatar.setStance(stance);
  }

  /** Advances the skinned rider's animation mixer (no-op for the rigid rider). */
  updateSkinned(frameDeltaSec: number): void {
    this.avatar.updateSkinned(frameDeltaSec);
  }

  /** Adds a prebuilt, already-seated group (e.g. the DREAM asset dressing). */
  addObject(object: THREE.Object3D): void {
    this.scene.add(object);
  }

  /** Terrain + lift + signs + debug view for the continuous mountain (P7). */
  addMountainWorld(
    terrain: TerrainGrid,
    definition: MountainDefinition,
    groundY: (x: number, z: number) => number,
    chairCountOf: (liftId: string) => number,
  ): void {
    this.terrainMesh = buildTerrainMesh(
      terrain,
      definition.pistes.map((piste) => piste.difficulty),
    );
    this.scene.add(this.terrainMesh);
    this.attachLiftAndSignage(definition, groundY, chairCountOf);
  }

  /**
   * GLB-authored mountain world (P9): the extracted TERRAIN_GAME visual (same
   * buffers as the collider), horizon skirt, lifts, signs and debug view.
   */
  addMeshMountainWorld(
    terrain: MeshTerrain,
    definition: MountainDefinition,
    chairCountOf: (liftId: string) => number,
  ): void {
    this.meshTerrain = terrain;
    this.horizonMaterials = [...terrain.horizonMaterials];
    this.scene.add(terrain.mesh);
    this.scene.add(terrain.horizon);
    this.scene.add(terrain.props);
    this.attachLiftAndSignage(definition, terrain.groundYAt, chairCountOf);

    // Discrete cumulus puffs above the peaks (low-poly pivot — the old sea-of-
    // clouds plane read as a fog band; the target wants individual clouds).
    this.cloudSea = addCumulusField(
      this.scene,
      terrain.bounds.maxY,
      (terrain.bounds.minX + terrain.bounds.maxX) / 2,
      (terrain.bounds.minZ + terrain.bounds.maxZ) / 2,
    );

    this.overviewCamera = this.buildOverviewCamera(terrain.bounds);
  }

  /**
   * Procedural world (PinePeak): mounts the prebuilt visuals, trail signs,
   * debug view, cumulus field and the F5 overview framing.
   */
  addWorldVisuals(
    world: WorldVisuals,
    definition: MountainDefinition,
    groundY: (x: number, z: number) => number,
  ): void {
    this.world = world;
    this.scene.add(world.root);
    if (this.characterTemplate) world.setCharacter?.(this.characterTemplate);
    if (this.boardTemplate) world.setBoardModel?.(this.boardTemplate);
    this.signsGroup = buildSigns(definition.signs, groundY);
    this.scene.add(this.signsGroup);
    this.debugView = new MountainDebugView(definition);
    this.scene.add(this.debugView.group);
    const b = world.bounds;
    this.cloudSea = addCumulusField(
      this.scene,
      b.maxY,
      (b.minX + b.maxX) / 2,
      (b.minZ + b.maxZ) / 2,
    );
    this.overviewCamera = this.buildOverviewCamera(b);
  }

  /** Shared world tail: lift visuals, signs, piste markers, debug view. */
  private attachLiftAndSignage(
    definition: MountainDefinition,
    groundY: (x: number, z: number) => number,
    chairCountOf: (liftId: string) => number,
  ): void {
    for (const lift of definition.lifts) {
      const visuals = new LiftVisuals(lift, chairCountOf(lift.id), groundY);
      this.liftVisuals.set(lift.id, visuals);
      this.scene.add(visuals.group);
    }

    this.signsGroup = buildSigns(definition.signs, groundY);
    this.scene.add(this.signsGroup);

    this.pisteMarkers = buildPisteMarkers(definition, groundY);
    this.scene.add(this.pisteMarkers);

    this.debugView = new MountainDebugView(definition);
    this.scene.add(this.debugView.group);
  }

  /** F5 dev overview: high oblique framing of the whole mountain. */
  private buildOverviewCamera(bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    minZ: number;
    maxZ: number;
  }): THREE.PerspectiveCamera {
    const camera = new THREE.PerspectiveCamera(58, 1, 1, 16000);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    const spanX = bounds.maxX - bounds.minX;
    const spanZ = bounds.maxZ - bounds.minZ;
    const span = Math.max(spanX, spanZ);
    // South-east oblique; pitched shallowly enough that the horizon rings
    // and sky stay in frame (the mountain must not read as a floating slab).
    camera.position.set(centerX + span * 0.32, bounds.maxY + span * 0.3, centerZ + span * 0.52);
    camera.lookAt(centerX, bounds.minY + (bounds.maxY - bounds.minY) * 0.32, centerZ);
    return camera;
  }

  /** Overrides the mist band for maps that want a tighter horizon (dream).
   *  Delegates wholly to FogRestore: the pair is stashed as the restore
   *  target and applied live while the normal camera is active (P12.1 C). */
  setFogRange(near: number, far: number): void {
    if (!(this.scene.fog instanceof THREE.Fog)) return;
    this.fogRestore.setNormalRange(near, far);
  }

  /**
   * Compiles every scene material ahead of the first frame (parallel with
   * KHR_parallel_shader_compile). Bounded: never holds the start > 2.5 s.
   */
  async precompile(): Promise<void> {
    const compile = this.gl.compileAsync(this.scene, this.camera.camera).catch(() => undefined);
    await Promise.race([compile, new Promise((resolve) => setTimeout(resolve, 2500))]);
  }

  /** View distance of the chase camera (m) — pair with the fog far so what
   *  the fog fully hides is clipped instead of drawn. */
  setViewDistance(meters: number): void {
    this.camera.setFar(meters);
  }

  /** Toggles the dev overview camera (does not touch the chase camera).
   *  Pushes the fog with it: the overview sits kilometers away from the
   *  massif. Idempotent (P12.1 C): called every frame, acts only on real
   *  transitions — the original fog range is saved once on entry and
   *  restored verbatim on exit. */
  setOverviewCamera(enabled: boolean): void {
    const camera = this.overviewCamera;
    if (enabled && camera && !this.overviewEnabled) {
      camera.aspect = this.containerSize.width / this.containerSize.height;
      camera.updateProjectionMatrix();
    }
    this.overviewEnabled = enabled;
    this.fogRestore.setEnabled(enabled);
  }

  /** Per-frame chair sync (simulation poses, same order/count). Distance-gated
   *  against the last interpolated player position (one frame stale — fine at
   *  the 600 m gate scale): far lifts freeze with zero instances drawn. */
  updateLiftChairs(liftId: string, poses: readonly ChairPose[]): void {
    const worldLift = this.world?.lifts.get(liftId);
    if (worldLift) {
      const c = worldLift.centroid;
      const r = worldLift.syncRadiusM;
      const d2 = (c.x - this.interpolated.x) ** 2 + (c.z - this.interpolated.z) ** 2;
      if (d2 < r * r) worldLift.update(poses);
      return;
    }
    const visuals = this.liftVisuals.get(liftId);
    if (!visuals) return;
    const c = visuals.chairCentroid;
    const dx = c.x - this.interpolated.x;
    const dy = c.y - this.interpolated.y;
    const dz = c.z - this.interpolated.z;
    if (dx * dx + dy * dy + dz * dz > CHAIR_UPDATE_MAX_DIST_M * CHAIR_UPDATE_MAX_DIST_M) {
      visuals.hideChairs();
      return;
    }
    visuals.updateChairs(poses);
  }

  /** F2: in-world mountain debug overlay (centerlines, regions, lift path)
   *  + difficulty tint on the snow (P9.5 §38 — tint vive só no debug). */
  setMountainDebugView(enabled: boolean): void {
    this.debugView?.setEnabled(enabled);
    this.meshTerrain?.setDebugTint(enabled);
  }

  /** Applies gizmo enable/toggle state (from DebugControls). */
  setDebugGizmoState(enabled: boolean, toggles: Readonly<DebugGizmoToggles>): void {
    this.debugGizmos.setEnabled(enabled);
    this.debugGizmos.setToggles(toggles);
  }

  /** Data-driven impact: shake scaled by impact speed (no dip — see below). */
  addImpact(impactSpeedMs: number): void {
    this.camera.addImpact(impactSpeedMs);
  }

  /** Landing dip impulse — dispatched separately so each effect fires once. */
  addLandingDip(impactSpeedMs: number): void {
    this.camera.addLandingDip(impactSpeedMs);
  }

  /** Injects the terrain probe used for camera collision avoidance. */
  setCollisionProbe(probe: CollisionProbe | null): void {
    this.collisionProbe = probe;
  }

  /** Camera diagnostics for the overlay (FOV / roll). */
  get cameraInfo(): { fovDeg: number; rollDeg: number } {
    return this.camera.info;
  }

  /** Per-frame render statistics for diagnostics (read-only info struct). */
  get renderInfo(): THREE.WebGLInfo {
    return this.gl.info;
  }

  dispose(): void {
    this.postFX?.dispose();
    this.resizeObserver.disconnect();
    this.debugGizmos.dispose();
    this.sky?.dispose();
    this.disposeScene();
    this.gl.dispose();
    this.gl.domElement.remove();
  }

  /** Keeps the shadow frustum around the player. */
  private updateSun(target: Vec3): void {
    this.sun.position.set(
      target.x + this.sunOffset.x,
      target.y + this.sunOffset.y,
      target.z + this.sunOffset.z,
    );
    this.sun.target.position.set(target.x, target.y, target.z);
    this.sun.target.updateMatrixWorld();
  }

  private disposeScene(): void {
    this.avatar.dispose();
    this.spray.dispose();
    this.trail.dispose();
    if (this.cloudSea) {
      this.cloudSea.dispose();
      this.cloudSea = null;
    }
    if (this.pisteMarkers) {
      disposeObject3D(this.pisteMarkers);
      this.pisteMarkers = null;
    }
    if (this.terrainMesh) {
      this.terrainMesh.geometry.dispose();
      (this.terrainMesh.material as THREE.Material).dispose();
      this.scene.remove(this.terrainMesh);
      this.terrainMesh = null;
    }
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
    if (this.meshTerrain) {
      this.meshTerrain.dispose();
      this.meshTerrain = null;
    }
    for (const visuals of this.liftVisuals.values()) visuals.dispose();
    this.liftVisuals.clear();
    if (this.signsGroup) {
      disposeObject3D(this.signsGroup);
      this.signsGroup = null;
    }
    this.debugView?.dispose();
    this.debugView = null;
  }

  private readContainerSize(): void {
    this.containerSize = {
      width: Math.max(1, this.container.clientWidth),
      height: Math.max(1, this.container.clientHeight),
    };
  }

  /**
   * Adaptive resolution: holds the display's refresh rate by trading pixels.
   * The refresh interval is estimated as the smallest frame delta seen (it
   * drifts up slowly so a 120 Hz → 60 Hz monitor move is picked up); when the
   * averaged frame runs 30% over it the render scale steps down, and when
   * frames fit comfortably it steps back up. Hitches > 100 ms (hidden tab,
   * GC, shader compile) are ignored.
   */
  private adaptResolution(frameDeltaSec: number): void {
    if (renderQuality() === 'low') return;
    const ms = frameDeltaSec * 1000;
    if (!(ms > 0) || ms > 100) return;
    this.refreshMs = Math.min(this.refreshMs * 1.0004, ms);
    this.frameEmaMs = this.frameEmaMs === 0 ? ms : this.frameEmaMs * 0.94 + ms * 0.06;
    if (++this.adaptFrames < 90) return;
    this.adaptFrames = 0;
    const budget = Math.max(this.refreshMs, 1000 / 240);
    let next = this.resScale;
    if (this.frameEmaMs > budget * 1.3) next = Math.max(MIN_RES_SCALE, this.resScale * 0.87);
    else if (this.frameEmaMs < budget * 1.06) next = Math.min(1, this.resScale * 1.08);
    if (Math.abs(next - this.resScale) > 0.005) {
      this.resScale = next;
      this.applySize();
    }
  }

  /** Current adaptive render scale (1 = native pixel ratio). */
  get resolutionScale(): number {
    return this.resScale;
  }

  private applySize(): void {
    const basePixelRatio = Math.min(window.devicePixelRatio, renderQuality() === 'low' ? 1 : 2);
    const pixelRatio = Math.max(0.5, basePixelRatio * this.resScale);
    this.gl.setPixelRatio(pixelRatio);
    this.gl.setSize(this.containerSize.width, this.containerSize.height, false);
    this.postFX?.setSize(this.containerSize.width, this.containerSize.height, pixelRatio);
    this.camera.setAspect(this.containerSize.width / this.containerSize.height);
  }
}
