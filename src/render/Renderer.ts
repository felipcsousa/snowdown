import * as THREE from 'three';
import type { SimulationState } from '../simulation/state/SimulationState';
import { lerpVec3 } from '../simulation/state/interpolation';
import type { Vec3 } from '../simulation/state/Vec3';
import type { Quat } from '../physics/PhysicsWorld';
import type { ChairPose } from '../simulation/mountain/LiftSystem';
import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';
import type { TerrainGrid } from '../simulation/mountain/TerrainGrid';
import { SceneManager } from './SceneManager';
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
 * Render adapter. Reads interpolated simulation state and draws it; owns no
 * authoritative gameplay data (docs/ARCHITECTURE.md).
 */
export class Renderer {
  private collisionProbe: CollisionProbe | null = null;
  private readonly gl: THREE.WebGLRenderer;
  private readonly sceneManager = new SceneManager();
  private readonly camera: ChaseCamera;
  private readonly debugGizmos = new DebugGizmos();
  private readonly interpolated: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly resizeObserver: ResizeObserver;
  private containerSize = { width: 1, height: 1 };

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

    this.camera = new ChaseCamera(1);
    this.sceneManager.scene.add(this.debugGizmos.group);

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
    this.sceneManager.avatar.setPose(
      this.interpolated,
      player.boardLateral,
      player.boardUp,
      player.boardForward,
      bankingFromEdge(player.board.edgeAngleDeg, player.grounded),
    );
    this.sceneManager.updateSun(this.interpolated);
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

    this.gl.render(this.sceneManager.scene, this.camera.camera);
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

  /** Adds a graybox track box matching a physics collider. */
  addTrackSegment(center: Vec3, rotation: Quat, halfExtents: Vec3, alternate: boolean): void {
    this.sceneManager.addTrackSegment(center, rotation, halfExtents, alternate);
  }

  /** Terrain + lift + signs + debug view for the continuous mountain (P7). */
  addMountainWorld(
    terrain: TerrainGrid,
    definition: MountainDefinition,
    groundY: (x: number, z: number) => number,
    chairCountOf: (liftId: string) => number,
  ): void {
    this.sceneManager.addMountainWorld(terrain, definition, groundY, chairCountOf);
  }

  /** Per-frame chair sync (simulation poses, same order/count). */
  updateLiftChairs(liftId: string, poses: readonly ChairPose[]): void {
    this.sceneManager.updateLiftChairs(liftId, poses);
  }

  /** F2: in-world mountain debug overlay (centerlines, regions, lift path). */
  setMountainDebugView(enabled: boolean): void {
    this.sceneManager.setDebugViewEnabled(enabled);
  }

  /** Applies gizmo enable/toggle state (from DebugControls). */
  setDebugGizmoState(enabled: boolean, toggles: Readonly<DebugGizmoToggles>): void {
    this.debugGizmos.setEnabled(enabled);
    this.debugGizmos.setToggles(toggles);
  }

  /** Per-frame render statistics for diagnostics (read-only info struct). */
  get renderInfo(): THREE.WebGLInfo {
    return this.gl.info;
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.debugGizmos.dispose();
    this.sceneManager.dispose();
    this.gl.dispose();
    this.gl.domElement.remove();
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
