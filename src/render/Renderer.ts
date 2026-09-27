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
  type LightingRig,
} from './LightingSetup';
import { DREAM_PRESENTATION, type PresentationProfile } from './presentation';
import { FogRestore } from './fogRestore';
import { updateHorizonMaterials } from './mountain/HorizonMaterial';
import { buildPisteMarkers } from './mountain/PisteMarkers';
import { addCumulusField, type CumulusField } from './mountain/CloudSea';
import { SnowSpray } from './objects/SnowSpray';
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
  dispose(): void;
}

/** Presentation-only bank; board frame itself follows the ground normal. */
// r39: 0.62 -> 0.72 rad and full bank at 50° (was 60°) — the reference rider
// carves with ~30° of body lean at mid edge angles; the sim's carve pulses
// peak ~35°, which must read aggressive, not upright.
const MAX_BANK_RAD = 0.72;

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
  private readonly sprayVelocity = new THREE.Vector3();
  private readonly sprayOutward = new THREE.Vector3();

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

    this.avatar = new SnowboarderAvatar();
    this.scene.add(this.avatar.object);

    this.camera = new ChaseCamera(1);
    this.scene.add(this.debugGizmos.group);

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
    input?: { brake: number; skate: number },
  ): void {
    lerpVec3(previous.player.position, current.player.position, alpha, this.interpolated);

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
    this.avatar.setSkinnedMotion(Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z));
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
      },
      this.collisionProbe ?? undefined,
    );

    if (visuals?.debug) {
      this.debugGizmos.update({ position: this.interpolated, ...visuals.debug });
    }

    // Carve spray: powder kicked from the board tail while edging at speed.
    const speed = Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z);
    const carve = Math.min(1, Math.abs(player.board.edgeAngleDeg) / 55);
    const strength = player.grounded
      ? Math.min(1, Math.max(0, (speed - 4) / 8) * (0.55 + 0.45 * carve))
      : 0;
    if (strength > 0.02) {
      this.avatar.getSprayOrigin(this.sprayOrigin);
      this.sprayVelocity.set(player.velocity.x, player.velocity.y, player.velocity.z);
      this.spray.update(frameDeltaSec, {
        origin: this.sprayOrigin,
        velocity: this.sprayVelocity,
        strength,
      });
    } else {
      this.spray.update(frameDeltaSec, null);
    }

    const camera =
      this.overviewEnabled && this.overviewCamera ? this.overviewCamera : this.camera.camera;
    const elapsed = performance.now() / 1000;
    this.sky?.follow(camera, elapsed);
    updateHorizonMaterials(this.horizonMaterials, camera);
    this.world?.update?.(camera);
    this.gl.render(this.scene, camera);
  }

  /** Forwards the collected-token set to the world visuals (if any). */
  setCollectedTokens(ids: ReadonlySet<number>): void {
    this.world?.setCollectedTokens?.(ids);
  }

  /** Applies a mountain's presentation profile (lighting + chase framing).
   *  Called by the chosen bundle on attach; the default rig is the audited
   *  dream look — a map that needs its own carries its profile instead of
   *  overriding the shared tuning. */
  applyPresentation(profile: PresentationProfile): void {
    applyLightingProfile(this.gl, this.scene, this.rig, profile.lighting);
    this.sunOffset.copy(sunOffset(profile.lighting));
    this.camera.setFraming(profile.camera);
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
    } else {
      this.avatar.attachModel(model, opts);
    }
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

  private applySize(): void {
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, renderQuality() === 'low' ? 1 : 2));
    this.gl.setSize(this.containerSize.width, this.containerSize.height, false);
    this.camera.setAspect(this.containerSize.width / this.containerSize.height);
  }
}
