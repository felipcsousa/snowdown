import * as THREE from 'three';
import type { SimulationState } from '../simulation/state/SimulationState';
import { lerpVec3 } from '../simulation/state/interpolation';
import type { Vec3 } from '../simulation/state/Vec3';
import type { ChairPose } from '../simulation/mountain/LiftSystem';
import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import type { TerrainGrid } from '../simulation/mountain/TerrainGrid';
import { buildTerrainMesh } from './mountain/TerrainMesh';
import { LiftVisuals } from './mountain/LiftVisuals';
import { buildSigns } from './mountain/Signs';
import { MountainDebugView } from './mountain/MountainDebugView';
import { SnowboarderAvatar } from './objects/SnowboarderAvatar';
import { ChaseCamera, type CollisionProbe } from './cameras/ChaseCamera';
import { DebugGizmos, type DebugGizmoData, type DebugGizmoToggles } from './debug/DebugGizmos';

/** Optional debug visualization payload (gizmos read sim + input state). */
export type DebugFrameData = Omit<DebugGizmoData, 'position'>;

export interface FrameVisuals {
  debug?: DebugFrameData;
}

/** Max lean = max edge angle (tuning); banking halves while airborne. */
const MAX_BANK_RAD = 0.4;

/** Visual banking hint derived from the board's edge state (render policy). */
function bankingFromEdge(edgeAngleDeg: number, grounded: boolean): number {
  return (edgeAngleDeg / 60) * MAX_BANK_RAD * (grounded ? 1 : 0.4);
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
  private readonly resizeObserver: ResizeObserver;
  private containerSize = { width: 1, height: 1 };

  // --- cena ---
  readonly scene = new THREE.Scene();
  private readonly avatar: SnowboarderAvatar;
  private readonly sun: THREE.DirectionalLight;
  private readonly sunOffset = new THREE.Vector3(25, 40, 15);
  private terrainMesh: THREE.Mesh | null = null;
  private readonly liftVisuals = new Map<string, LiftVisuals>();
  private signsGroup: THREE.Group | null = null;
  private debugView: MountainDebugView | null = null;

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
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;

    this.gl.domElement.style.display = 'block';
    this.gl.domElement.style.width = '100%';
    this.gl.domElement.style.height = '100%';
    container.appendChild(this.gl.domElement);

    // Cena: céu, névoa longa o bastante para ler o vale (P7), luzes, avatar.
    const skyColor = 0x9ec5e8;
    this.scene.background = new THREE.Color(skyColor);
    this.scene.fog = new THREE.Fog(skyColor, 180, 2100);

    const hemi = new THREE.HemisphereLight(0xdfefff, 0x8fa3b5, 0.9);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 160;
    this.sun.shadow.camera.left = -45;
    this.sun.shadow.camera.right = 45;
    this.sun.shadow.camera.top = 45;
    this.sun.shadow.camera.bottom = -45;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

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
  ): void {
    lerpVec3(previous.player.position, current.player.position, alpha, this.interpolated);

    const player = current.player;
    this.avatar.setPose(
      this.interpolated,
      player.boardLateral,
      player.boardUp,
      player.boardForward,
      // P8: a fallen rider loses banking — the board flattens onto the snow
      // (controlAuthority is 0 while FALLEN, ramps back in RECOVERING).
      bankingFromEdge(player.board.edgeAngleDeg * player.controlAuthority, player.grounded),
    );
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
      },
      this.collisionProbe ?? undefined,
    );

    if (visuals?.debug) {
      this.debugGizmos.update({ position: this.interpolated, ...visuals.debug });
    }

    this.gl.render(this.scene, this.camera.camera);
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

    for (const lift of definition.lifts) {
      const visuals = new LiftVisuals(lift, chairCountOf(lift.id), groundY);
      this.liftVisuals.set(lift.id, visuals);
      this.scene.add(visuals.group);
    }

    this.signsGroup = buildSigns(definition.signs);
    this.scene.add(this.signsGroup);

    this.debugView = new MountainDebugView(definition);
    this.scene.add(this.debugView.group);
  }

  /** Per-frame chair sync (simulation poses, same order/count). */
  updateLiftChairs(liftId: string, poses: readonly ChairPose[]): void {
    this.liftVisuals.get(liftId)?.updateChairs(poses);
  }

  /** F2: in-world mountain debug overlay (centerlines, regions, lift path). */
  setMountainDebugView(enabled: boolean): void {
    this.debugView?.setEnabled(enabled);
  }

  /** Applies gizmo enable/toggle state (from DebugControls). */
  setDebugGizmoState(enabled: boolean, toggles: Readonly<DebugGizmoToggles>): void {
    this.debugGizmos.setEnabled(enabled);
    this.debugGizmos.setToggles(toggles);
  }

  /** Data-driven impact: shake + landing dip scaled by impact speed. */
  addImpact(impactSpeedMs: number): void {
    this.camera.addImpact(impactSpeedMs);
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
    if (this.terrainMesh) {
      this.terrainMesh.geometry.dispose();
      (this.terrainMesh.material as THREE.Material).dispose();
      this.scene.remove(this.terrainMesh);
      this.terrainMesh = null;
    }
    for (const visuals of this.liftVisuals.values()) visuals.dispose();
    this.liftVisuals.clear();
    this.signsGroup?.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const material = object.material;
        for (const m of Array.isArray(material) ? material : [material]) {
          m.dispose();
          if (m instanceof THREE.MeshBasicMaterial) m.map?.dispose();
        }
      }
    });
    this.signsGroup?.removeFromParent();
    this.signsGroup = null;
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
    this.gl.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.gl.setSize(this.containerSize.width, this.containerSize.height, false);
    this.camera.setAspect(this.containerSize.width / this.containerSize.height);
  }
}
