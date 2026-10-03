import type { ResidencyStats } from './mountain/pinepeak/sceneryResidency';
import type { SceneryRegionStats } from './mountain/pinepeak/sceneryRegions';
import type { FoliageRider, FoliageTouch } from './mountain/pinepeak/pinepeakFoliageContact';
import * as THREE from 'three';
import type { SimulationState } from '../simulation/state/SimulationState';
import { lerpVec3 } from '../simulation/state/interpolation';
import type { Vec3 } from '../simulation/state/Vec3';
import type { ChairPose } from '../simulation/mountain/LiftSystem';
import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import { buildSigns } from './mountain/Signs';
import { MountainDebugView } from './mountain/MountainDebugView';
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
import { PINEPEAK_PRESENTATION, type PresentationProfile } from './presentation';
import { FogRestore } from './fogRestore';
import { addCumulusField, type CumulusField } from './mountain/CloudSea';
import { addDriftClouds, type DriftClouds } from './DriftClouds';
import { addSnowfall, SNOWFALL_COUNT, SNOWFALL_COUNT_LOW, type Snowfall } from './Snowfall';
import { hazedFogRange, type WeatherLook } from './weatherLook';
import { advanceSnowDrift, setSnowSurface, WIND_HEADING } from './snowSurface';
import { addBirds, type Birds } from './Birds';
import { SnowSpray } from './objects/SnowSpray';
import { SnowTrail } from './objects/SnowTrail';
import { ContactShadow } from './objects/ContactShadow';
import { RiderPresentation } from './objects/riderPresentation';
import { LiftAnimClock } from './objects/liftAnim';
import {
  boardingSkatePulse,
  riderFrame,
  riderSeated,
  type RiderDriveInput,
} from './objects/riderFrame';
import { PostFX, supportsPostFX } from './PostFX';
import { installValleyMist } from './valleyMist';
import type { Stance } from './stance';
import { applySunTint, SUN_UNIFORM, timeOfDayFromHash, type TimeOfDay } from './timeOfDay';
import { disposeObject3D } from './disposeObject3D';
import { isTouchDevice, renderQuality } from './quality';

/** Optional debug visualization payload (gizmos read sim + input state). */
export type DebugFrameData = Omit<DebugGizmoData, 'position'>;

export interface FrameVisuals {
  debug?: DebugFrameData;
  /** Off the groomed pistes (the board rides the loose snow there). */
  offPiste?: boolean;
}

/** Chair sink of one lift (procedural worlds own their lift visuals).
 *  syncRadiusM: chair poses freeze beyond this distance from the player —
 *  each lift owns its gate (the renderer stays map-agnostic). */
export interface LiftChairView {
  readonly centroid: THREE.Vector3;
  readonly syncRadiusM: number;
  /** `eye`: where the rider is (lifts may draw far chairs cheaper). */
  update(poses: readonly ChairPose[], eye?: { x: number; z: number }): void;
}

/** The player's rider as the world sees it: who its inhabitants pay
 *  attention to, and what brushes through its foliage. */
export interface WorldFocus extends FoliageRider {
  speedMs: number;
  /** The lift the rider is getting on / riding, if any (crowds make room). */
  lift: { id: string; status: 'boarding' | 'riding'; chair: number; progress: number } | null;
}

/** Contact-shadow ground probe: straight down, this far (m). */
const GROUND_PROBE_DOWN: Vec3 = { x: 0, y: -1, z: 0 };
const GROUND_PROBE_MAX_M = 40;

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
  update?(camera: THREE.Camera, focus: WorldFocus): void;
  /** A trick was landed at (x, z), `size` 0..1: crowds may react. */
  cheer?(x: number, z: number, size: number): void;
  drainFoliageTouches?(): FoliageTouch[];
  sceneryStats?(): Record<string, ResidencyStats | SceneryRegionStats>;
  /** Hides collected pickups (game layer owns the collected set). */
  setCollectedTokens?(ids: ReadonlySet<number>): void;
  /** The skinned rider is ready (its GLB scene, clips on `.animations`):
   *  worlds may populate crowds from it. Called once, whichever lands first.
   *  `looks`: more characters on the same skeleton, for a crowd that is not
   *  one rider in many jackets (null when their GLB did not load). */
  setCharacter?(template: THREE.Object3D, looks?: THREE.Object3D | null): void;
  /** The staff's models are ready (one skinned mesh per person, on the
   *  rider's skeleton): the instructors and the guide may wear them. */
  setStaff?(template: THREE.Object3D): void;
  /** The heliski helicopter's model is ready (it parks on the helipad). */
  setHelicopter?(template: THREE.Object3D): void;
  /** The Blender snowboard deck is ready (crowd boards may use it). */
  setBoardModel?(board: THREE.Object3D): void;
  /** Personal bests per piste (start boards show them). */
  setPisteRecords?(best: (pisteId: string) => number | null): void;
  dispose(): void;
}

/** How many times faster the clouds drift at the height of a lift ride. */
const SKY_LAPSE_RATE = 24;

/** Adaptive resolution floor (fraction of the native pixel ratio). */
const MIN_RES_SCALE = 0.55;

/**
 * Render adapter — the only module of the render layer. Owns the THREE.Scene
 * (sky, lights, terrain, lift, signs, debug view) and draws the interpolated
 * simulation state; owns no authoritative gameplay data (docs/ARCHITECTURE.md).
 */
export class Renderer {
  private groundClearanceProbe: CollisionProbe | null = null;
  private collisionProbe: CollisionProbe | null = null;
  private readonly gl: THREE.WebGLRenderer;
  private readonly camera: ChaseCamera;
  private readonly debugGizmos = new DebugGizmos();
  private readonly interpolated: Vec3 = { x: 0, y: 0, z: 0 };
  /** The rider as the world's inhabitants see it (same vector, live). */
  private readonly worldFocus: WorldFocus = {
    position: this.interpolated,
    velocity: { x: 0, y: 0, z: 0 },
    speedMs: 0,
    active: false,
    lift: null,
  };
  private readonly focusLift: NonNullable<WorldFocus['lift']> = {
    id: '',
    status: 'boarding',
    chair: -1,
    progress: 0,
  };
  /** Seat-right scratch: refreshed from the player's yaw every seated frame
   *  and kept otherwise — the frame plan's seat offset builds from it,
   *  deliberately stale through the stand-up decay (see riderFrame.ts). */
  private readonly seatRight: Vec3 = { x: 1, y: 0, z: 0 };
  private readonly resizeObserver: ResizeObserver;
  private containerSize = { width: 1, height: 1 };
  private readonly drawingSize = new THREE.Vector2();

  // --- cena ---
  readonly scene = new THREE.Scene();
  private readonly avatar: SnowboarderAvatar;
  private readonly rig: LightingRig;
  private readonly sun: THREE.DirectionalLight;
  private readonly sunOffset = new THREE.Vector3(25, 40, 15);
  private sky: Sky | null = null;
  private signsGroup: THREE.Group | null = null;
  private debugView: MountainDebugView | null = null;
  private overviewCamera: THREE.PerspectiveCamera | null = null;
  private overviewEnabled = false;
  /** Idempotent F5 fog save/restore (P12.1 C) — see fogRestore.ts. */
  private readonly fogRestore: FogRestore;
  private cloudSea: CumulusField | null = null;
  private driftClouds: DriftClouds | null = null;
  private birds: Birds | null = null;
  /** Snowfall around the camera (fewer flakes in `#low`). */
  private snowfall: Snowfall | null = null;
  /** The weather on screen (setWeather), and the clear-day fog range it
   *  closes in from (setFogRange). */
  private weather: WeatherLook | null = null;
  private clearFog = { near: 0, far: 0 };
  /** The clouds' own clock (s): it runs ahead on a lift ride (setSkyLapse). */
  private skyTimeSec = 0;
  private skyLapse = 0;
  private world: WorldVisuals | null = null;
  private readonly spray = new SnowSpray();
  private readonly sprayOrigin = new THREE.Vector3();
  private postFX: PostFX | null = null;
  private resScale = 1;
  private refreshMs = 1000 / 30;
  private frameEmaMs = 0;
  private adaptFrames = 0;
  private tod: TimeOfDay = timeOfDayFromHash(window.location.hash);
  private lightingProfile: LightingProfile = PINEPEAK_PRESENTATION.lighting;
  /** Stateful rider presentation (switch/slide blends, fall/landing pulses,
   *  animation input) — see riderPresentation.ts. */
  private readonly riderPres = new RiderPresentation();
  private readonly liftAnim = new LiftAnimClock();
  private readonly sprayOutward = new THREE.Vector3();
  private readonly trail = new SnowTrail();
  /** Skinned rider scene, kept for world crowds (setCharacter). */
  private characterTemplate: THREE.Object3D | null = null;
  /** The crowd's own looks, handed over with the rider (setCharacter). */
  private crowdLooks: THREE.Object3D | null = null;
  private helicopterTemplate: THREE.Object3D | null = null;
  /** Staff characters, kept for world crowds (setStaff). */
  private staffTemplate: THREE.Object3D | null = null;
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
    soft: 0,
  };
  private readonly sprayVelocity = new THREE.Vector3();
  private readonly contactShadow = new ContactShadow();
  private readonly shadowDir = new THREE.Vector3();
  private readonly shadowRight = new THREE.Vector3();
  private readonly shadowUp = new THREE.Vector3();
  private readonly shadowTarget = new THREE.Vector3();
  private readonly shadowGround = new THREE.Vector3();
  private readonly shadowForward = new THREE.Vector3();

  constructor(private readonly container: HTMLElement) {
    // Before anything compiles: every fogged material gets the valley mist.
    installValleyMist();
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

    // Accumulate scene, shadows and postprocessing instead of reporting only the final quad.
    this.gl.info.autoReset = false;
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
    this.rig = setupLighting(this.scene, this.gl, PINEPEAK_PRESENTATION.lighting);
    this.sun = this.rig.sun;
    this.fogRestore = new FogRestore(this.rig.fog);
    this.clearFog = { near: this.rig.fog.near, far: this.rig.fog.far };

    // Sol no céu NORTE (hemisfério sul — El Colorado/Chile): sombras caem
    // para o sul, legíveis na descida da câmera chase.
    this.sunOffset.copy(sunOffset(PINEPEAK_PRESENTATION.lighting));

    this.sky = addSky(this.scene, this.gl);
    this.scene.add(this.spray.points);
    this.scene.add(this.trail.mesh);
    this.scene.add(this.contactShadow.mesh);
    this.snowfall = addSnowfall(
      this.scene,
      renderQuality() === 'low' ? SNOWFALL_COUNT_LOW : SNOWFALL_COUNT,
    );

    this.avatar = new SnowboarderAvatar();
    this.scene.add(this.avatar.object);

    this.camera = new ChaseCamera(1);
    this.scene.add(this.debugGizmos.group);

    // Post chain: bloom + grade + speed blur on "Alta"; one graded output
    // pass on "Desempenho" and on phones; none without a float colour buffer.
    this.postFX = supportsPostFX(this.gl)
      ? new PostFX(
          this.gl,
          this.scene,
          this.camera.camera,
          renderQuality() === 'low' ? 'lite' : 'full',
        )
      : null;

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
    input?: RiderDriveInput,
  ): void {
    lerpVec3(previous.player.position, current.player.position, alpha, this.interpolated);
    this.adaptResolution(frameDeltaSec);

    const player = current.player;
    // On the chair the board frame is stale (no snowboard physics): pose the
    // rider from the chair heading and sit them down. The sim publishes what
    // the transport phase means (phaseKind) — seated on the chair, skating in,
    // standing off it — so no rendering-side thresholds to keep in step.
    const transport = current.transport;
    const seated = riderSeated(transport);
    if (seated) {
      this.seatRight.x = Math.cos(player.yaw);
      this.seatRight.z = Math.sin(player.yaw);
    }
    this.avatar.setSeated(seated);
    // Two pushes with the back foot on the way to the loading line.
    const boardingSkate = boardingSkatePulse(transport);
    // Rider presentation over the interpolated state: trick rotations,
    // switch/boardslide blends, animation input and the feedback scalars
    // (the state machine lives in riderPresentation.ts).
    const lift = this.liftAnim.update(transport, frameDeltaSec);
    const pres = this.riderPres.frame(
      previous.player,
      player,
      seated,
      {
        brake: input?.brake ?? 0,
        tuck: input?.tuck ?? 0,
        skatePulse: Math.max(input?.skate ?? 0, boardingSkate),
        steer: input?.steer ?? 0,
        fore: input?.fore ?? 0,
        lift,
      },
      frameDeltaSec,
    );
    // The whole rider block as a value (riderFrame.ts — pure): applied
    // verbatim below, in the plan's documented order.
    const plan = riderFrame({
      previous: previous.player,
      current: player,
      transport,
      alpha,
      input,
      pres,
      seatBlend: this.avatar.seatBlend,
      seatRight: this.seatRight,
    });
    this.avatar.setPose(
      plan.pose.position,
      plan.pose.lateral,
      plan.pose.up,
      plan.pose.forward,
      plan.pose.leanRad,
      plan.pose.edgePressure,
      plan.pose.speed,
      plan.pose.grounded,
      plan.pose.controlAuthority,
      plan.pose.drive,
    );
    const rot = plan.rot;
    if (rot.yawRad !== 0) this.avatar.object.rotateY(rot.yawRad);
    if (rot.pitchRad !== 0) this.avatar.object.rotateX(rot.pitchRad);
    if (rot.slideYawRad > 0) this.avatar.object.rotateY(rot.slideYawRad);
    if (rot.fallSpinRad !== 0) this.avatar.object.rotateY(rot.fallSpinRad);
    if (rot.fallRollRad !== 0) this.avatar.applyTumbleRoll(rot.fallRollRad);
    this.avatar.setAnimState(plan.anim);
    this.avatar.setOnFoot(plan.onFoot);
    this.avatar.updateSkinned(frameDeltaSec);
    if (plan.clearBoard && this.groundClearanceProbe) {
      this.avatar.clearBoardSurface(this.groundClearanceProbe);
    }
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
        boarding:
          current.transport.status === 'LIFT_BOARDING' ||
          current.transport.status === 'DISEMBARKING',
        chair: seated || lift !== null,
      },
      this.collisionProbe ?? undefined,
      this.groundClearanceProbe ?? undefined,
    );

    if (visuals?.debug) {
      this.debugGizmos.update({ position: this.interpolated, ...visuals.debug });
    }

    // Carve spray: powder kicked from the board tail while edging at speed;
    // while shaking the snow off, small puffs thrown from the body instead.
    const fb = plan.feedback;
    const speed = Math.hypot(player.velocity.x, player.velocity.y, player.velocity.z);
    // How loose the snow under the board is: powder off the piste, whatever
    // has fallen since the cats passed on it.
    const soft = this.weather ? (visuals?.offPiste ? this.weather.powder : this.weather.fresh) : 0;
    if (fb.sprayStrength > 0.02) {
      this.avatar.getSprayOrigin(this.sprayOrigin);
      this.sprayVelocity.set(player.velocity.x, player.velocity.y, player.velocity.z);
      // Positive edge = toe edge down (+lateral): snow flies to the heel side.
      const side = -Math.sign(player.board.edgeAngleDeg);
      this.sprayOutward
        .set(player.boardLateral.x * side, 0, player.boardLateral.z * side)
        .normalize();
      this.spray.update(frameDeltaSec, {
        origin: this.sprayOrigin,
        velocity: this.sprayVelocity,
        strength: Math.min(1, fb.sprayStrength),
        curtain: fb.sprayCurtain,
        outward: this.sprayOutward,
        soft,
      });
    } else if (fb.tumblePuffStrength > 0) {
      // A body sliding on the snow throws it up from where it lies.
      this.sprayOrigin.set(this.interpolated.x, this.interpolated.y + 0.1, this.interpolated.z);
      this.sprayVelocity.set(player.velocity.x, 0, player.velocity.z);
      this.spray.update(frameDeltaSec, {
        origin: this.sprayOrigin,
        velocity: this.sprayVelocity,
        strength: fb.tumblePuffStrength,
        soft,
      });
    } else {
      this.spray.update(frameDeltaSec, null);
    }

    // Board track: contact point shifted by the interpolation offset so the
    // ribbon ends under the drawn board, not one tick ahead of it.
    const ts = this.trailSample;
    ts.grounded = fb.trailContact;
    ts.point.set(
      player.groundPoint.x + this.interpolated.x - player.position.x,
      player.groundPoint.y + this.interpolated.y - player.position.y,
      player.groundPoint.z + this.interpolated.z - player.position.z,
    );
    ts.normal.set(player.groundNormal.x, player.groundNormal.y, player.groundNormal.z);
    ts.lateral.set(player.boardLateral.x, player.boardLateral.y, player.boardLateral.z);
    ts.speedMs = speed;
    ts.skid = player.board.skidRatio;
    ts.brake = fb.trailBrake;
    ts.soft = soft;
    this.trail.update(frameDeltaSec, ts);
    this.updateContactShadow(player, ts.point, ts.normal, seated);

    const camera =
      this.overviewEnabled && this.overviewCamera ? this.overviewCamera : this.camera.camera;
    const elapsed = performance.now() / 1000;
    this.sky?.follow(camera, elapsed);
    this.worldFocus.speedMs = speed;
    this.worldFocus.velocity = player.velocity;
    this.worldFocus.active = current.transport.status === 'RIDING' && player.condition === 'RIDING';
    const focusLift = this.focusLift;
    const liftStatus =
      transport.status === 'LIFT_BOARDING'
        ? 'boarding'
        : transport.status === 'ON_LIFT'
          ? 'riding'
          : null;
    if (liftStatus && transport.liftId) {
      focusLift.id = transport.liftId;
      focusLift.status = liftStatus;
      focusLift.chair = transport.chair;
      focusLift.progress = transport.phase;
      this.worldFocus.lift = focusLift;
    } else this.worldFocus.lift = null;
    this.world?.update?.(camera, this.worldFocus);
    this.skyTimeSec += frameDeltaSec * (1 + this.skyLapse * SKY_LAPSE_RATE);
    this.driftClouds?.update(this.skyTimeSec);
    this.birds?.update(elapsed);
    this.updateWeather(elapsed, frameDeltaSec);
    this.snowfall?.update(
      elapsed,
      frameDeltaSec,
      this.gl.getDrawingBufferSize(this.drawingSize).y,
      camera as THREE.PerspectiveCamera,
    );
    this.gl.info.reset();
    if (this.postFX) {
      // Overview/debug cameras get the grade but never the speed blur.
      const blurSpeed = camera === this.camera.camera ? speed * 3.6 : 0;
      this.postFX.render(camera, frameDeltaSec, blurSpeed);
    } else {
      this.gl.render(this.scene, camera);
    }
  }

  drainFoliageTouches(): FoliageTouch[] {
    return this.world?.drainFoliageTouches?.() ?? [];
  }

  /** Forwards the collected-token set to the world visuals (if any). */
  setCollectedTokens(ids: ReadonlySet<number>): void {
    this.world?.setCollectedTokens?.(ids);
  }

  /** Personal bests for the start boards (P21). */
  setPisteRecords(best: (pisteId: string) => number | null): void {
    this.world?.setPisteRecords?.(best);
  }

  /** Current time-of-day preset (sky, sun, fill, fog, exposure). */
  get timeOfDay(): TimeOfDay {
    return this.tod;
  }

  /**
   * Time of day on top of the mountain's lighting profile: the preset tints
   * and re-aims the sun, recolours sky/fog/fill, scales exposure and rebakes
   * the sky's environment map from the same light. The shared SUN_UNIFORM
   * carries the direction to the snow glints.
   */
  setTimeOfDay(tod: TimeOfDay): void {
    this.applyTimeOfDay(tod);
    this.bakeEnvironment(tod);
  }

  /**
   * Rebakes the sky's environment map for this light — costly, so it is done
   * once per step (DayLight's cuts and mid-ride bakes), never per frame of a
   * blend. Recolouring alone goes through `applyTimeOfDay` (private).
   */
  bakeEnvironment(tod: TimeOfDay): void {
    this.sky?.bakeColors(tod.zenith, tod.mid, tod.horizon, tod.sunDir, tod.sunGlow);
  }

  /** Recolours the world for `tod`, leaving the environment map as it is. */
  private applyTimeOfDay(tod: TimeOfDay): void {
    this.tod = tod;
    const profile = this.lightingProfile;
    this.sky?.setColors(tod.zenith, tod.mid, tod.horizon, tod.sunDir, false, tod.sunGlow);
    SUN_UNIFORM.value.copy(tod.sunDir);
    applySunTint(tod);
    this.sunOffset.copy(tod.sunDir).multiplyScalar(profile.sunDistanceM);
    this.sun.color.setHex(tod.sunColor);
    this.sun.intensity = profile.sun.intensity * tod.sunScale;
    this.rig.hemisphere.color.setHex(tod.hemiSky);
    this.rig.hemisphere.groundColor.setHex(tod.hemiGround);
    this.rig.hemisphere.intensity = profile.hemisphere.intensity * tod.hemiScale;
    this.rig.fog.color.setHex(tod.horizon);
    this.gl.toneMappingExposure = profile.exposure * tod.exposureScale;
    this.postFX?.setTone(tod.grade, tod.sunDir);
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
  setCharacterModel(
    model: THREE.Object3D,
    opts?: { preStanced?: boolean; skinned?: boolean },
    /** A denser mesh on the same skeleton, for the player alone: `model`
     *  stays the crowd's template and lends it the clips. */
    hero?: THREE.Object3D | null,
    /** More characters on the same skeleton, for the crowd (see
     *  WorldVisuals.setCharacter). */
    crowdLooks?: THREE.Object3D | null,
  ): void {
    if (opts?.skinned) {
      // The avatar borrows the clips for the hero and knows which jacket red
      // each GLB's texture carries (see SnowboarderAvatar.attachSkinnedModel).
      this.avatar.attachSkinnedModel(model, hero);
      this.characterTemplate = model;
      this.crowdLooks = crowdLooks ?? null;
      this.world?.setCharacter?.(model, this.crowdLooks);
    } else {
      this.avatar.attachModel(model, opts);
    }
  }

  /** The heliski helicopter (see WorldVisuals.setHelicopter). */
  setHelicopterModel(model: THREE.Object3D): void {
    this.helicopterTemplate = model;
    this.world?.setHelicopter?.(model);
  }

  /** The instructors' and the guide's own models (see WorldVisuals.setStaff). */
  setStaffModel(model: THREE.Object3D): void {
    this.staffTemplate = model;
    this.world?.setStaff?.(model);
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

  /**
   * The weather of this moment in the air and on the ground (the light is
   * DayLight's part). Cheap enough to call every frame: it moves with the
   * day, and the gusts on top of it are the renderer's own (updateWeather).
   */
  setWeather(look: WeatherLook): void {
    this.weather = look;
  }

  /**
   * A lift ride is where the day moves, and it should look like it: `lapse`
   * 0..1 fast-forwards the sky (the clouds stream overhead while the sun
   * and the weather cross the hour the ride costs).
   */
  setSkyLapse(lapse: number): void {
    this.skyLapse = Math.max(0, Math.min(1, lapse));
  }

  /** Per frame: the wind gusts, the air closes in and the ground follows. */
  private updateWeather(elapsedSec: number, dtSec: number): void {
    const look = this.weather;
    if (!look) return;
    // Snow comes in waves: over a minute or two the fall thickens and thins
    // (two periods that never line up), and the air closes and opens with
    // it. A dry sky has nothing to pulse.
    const squall =
      1 + 0.22 * Math.sin(elapsedSec * 0.071) + 0.14 * Math.sin(elapsedSec * 0.029 + 2.1);
    const falling = Math.max(0, (look.snow - 0.2) / 0.8);
    const snow = Math.min(1, look.snow * (1 + (squall - 1) * falling));
    const haze = Math.min(1, look.haze * (1 + (squall - 1) * falling));
    // Two slow waves that never line up: the wind breathes without a beat.
    const gust =
      0.8 + 0.22 * Math.sin(elapsedSec * 0.23) + 0.16 * Math.sin(elapsedSec * 0.61 + 1.3);
    const windMs = look.windMs * gust;
    const windX = WIND_HEADING.x * windMs;
    const windZ = WIND_HEADING.y * windMs;
    this.snowfall?.setWeather(snow, look.fallMs, look.flakeScale, windX, windZ, look.overcast);
    this.spray.setWind(windX * 0.6, windZ * 0.6);
    this.trail.setSnowfall(snow);
    setSnowSurface(look.fresh, look.powder, this.tod.sunGlow, look.drift * Math.min(1, gust));
    // Blown snow creeps: a fraction of the wind's own speed.
    advanceSnowDrift(2 + windMs * 0.55, dtSec);
    const fog = hazedFogRange(this.clearFog.near, this.clearFog.far, haze);
    this.fogRestore.setNormalRange(fog.near, fog.far);
  }

  /** Jacket earned in the notebook (sRGB; null = the rider's own). */
  setJacket(color: number | null): void {
    this.avatar.setJacket(color);
  }

  /** Front foot (regular / goofy) — presentation only. */
  setStance(stance: Stance): void {
    this.avatar.setStance(stance);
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
    if (this.characterTemplate) world.setCharacter?.(this.characterTemplate, this.crowdLooks);
    if (this.staffTemplate) world.setStaff?.(this.staffTemplate);
    if (this.helicopterTemplate) world.setHelicopter?.(this.helicopterTemplate);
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
    this.driftClouds = addDriftClouds(
      this.scene,
      b.maxY + 90,
      (b.minX + b.maxX) / 2,
      (b.minZ + b.maxZ) / 2,
    );
    // Flocks circle over the valleys beside the first piste.
    const line = definition.pistes[0]?.centerline ?? [];
    const anchors = [0.12, 0.4, 0.75]
      .map((t) => line[Math.floor((line.length - 1) * t)])
      .filter((p): p is NonNullable<typeof p> => p !== undefined);
    this.birds = addBirds(this.scene, anchors, groundY, b.maxY + 40);
    this.overviewCamera = this.buildOverviewCamera(b);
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
    this.clearFog = { near, far };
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

  /** A trick was landed (`size` 0..1): whoever stands near the rider reacts. */
  cheerCrowd(size: number): void {
    this.world?.cheer?.(this.interpolated.x, this.interpolated.z, size);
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
      if (d2 < r * r) worldLift.update(poses, this.interpolated);
      return;
    }
  }

  /** F2: in-world mountain debug overlay (centerlines, regions, lift path)
   *  + difficulty tint on the snow (P9.5 §38 — tint vive só no debug). */
  setMountainDebugView(enabled: boolean): void {
    this.debugView?.setEnabled(enabled);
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
  setGroundClearanceProbe(probe: CollisionProbe | null): void {
    this.groundClearanceProbe = probe;
  }

  setCollisionProbe(probe: CollisionProbe | null): void {
    this.collisionProbe = probe;
  }

  /** Camera diagnostics for the overlay (FOV / roll). */
  get cameraInfo(): { fovDeg: number; rollDeg: number } {
    return this.camera.info;
  }

  /** Per-frame render statistics for diagnostics (read-only info struct). */
  get sceneryStats() {
    return this.world?.sceneryStats?.() ?? {};
  }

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

  /** Rider decal: on the snow while riding, on the landing spot in the air
   *  (one downward ground ray per airborne frame). */
  private updateContactShadow(
    player: Readonly<SimulationState['player']>,
    contact: THREE.Vector3,
    normal: THREE.Vector3,
    seated: boolean,
  ): void {
    let heightM = 0;
    let visible = !seated;
    this.shadowGround.copy(contact);
    if (visible && !player.grounded) {
      const drop = this.groundClearanceProbe?.(
        this.interpolated,
        GROUND_PROBE_DOWN,
        GROUND_PROBE_MAX_M,
      );
      if (typeof drop === 'number') {
        heightM = drop;
        this.shadowGround.set(this.interpolated.x, this.interpolated.y - drop, this.interpolated.z);
      } else {
        visible = false;
      }
    }
    this.shadowForward.set(player.boardForward.x, player.boardForward.y, player.boardForward.z);
    this.contactShadow.update(this.shadowGround, normal, this.shadowForward, heightM, visible);
  }

  /** Keeps the shadow frustum around the player. */
  private updateSun(target: Vec3): void {
    // Snap the volume to whole shadow texels in light space: a frustum that
    // glides with the rider resamples every static shadow edge each frame,
    // and at speed the whole slope's shadows shimmer.
    const cam = this.sun.shadow.camera;
    const texel = (cam.right - cam.left) / this.sun.shadow.mapSize.x;
    const dir = this.shadowDir.copy(this.sunOffset).normalize();
    const right = this.shadowRight.set(0, 1, 0).cross(dir).normalize();
    const up = this.shadowUp.crossVectors(dir, right);
    const t = this.shadowTarget.set(target.x, target.y, target.z);
    const r = Math.round(t.dot(right) / texel) * texel;
    const u = Math.round(t.dot(up) / texel) * texel;
    const d = t.dot(dir);
    t.set(0, 0, 0).addScaledVector(right, r).addScaledVector(up, u).addScaledVector(dir, d);
    this.sun.position.copy(t).add(this.sunOffset);
    this.sun.target.position.copy(t);
    this.sun.target.updateMatrixWorld();
  }

  private disposeScene(): void {
    this.avatar.dispose();
    this.spray.dispose();
    this.trail.dispose();
    this.contactShadow.dispose();
    this.driftClouds?.dispose();
    this.driftClouds = null;
    this.birds?.dispose();
    this.birds = null;
    this.snowfall?.dispose();
    this.snowfall = null;
    if (this.cloudSea) {
      this.cloudSea.dispose();
      this.cloudSea = null;
    }
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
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
    // `low` renders at 1× on desktop; a phone's CSS pixels are too coarse for
    // that (a 3× panel would show a ~400p image), so touch devices get 1.5×.
    const lowRatio = isTouchDevice() ? 1.5 : 1;
    const basePixelRatio = Math.min(
      window.devicePixelRatio,
      renderQuality() === 'low' ? lowRatio : 2,
    );
    const pixelRatio = Math.max(0.5, basePixelRatio * this.resScale);
    this.gl.setPixelRatio(pixelRatio);
    this.gl.setSize(this.containerSize.width, this.containerSize.height, false);
    this.postFX?.setSize(this.containerSize.width, this.containerSize.height, pixelRatio);
    this.camera.setAspect(this.containerSize.width / this.containerSize.height);
  }
}
