import type { ArenaHandles } from '../../src/simulation/systems/WorldSetup';
import type { BodyHandle, PhysicsWorld, Quat } from '../../src/physics/PhysicsWorld';
import type { Vec3 } from '../../src/simulation/state/Vec3';
import { quatFromAxisAngle } from '../../src/physics/PhysicsWorld';

/**
 * Graybox test track (P2). Pure data + builders: the simulation creates fixed
 * cuboid colliders from it and the render layer creates matching boxes.
 * 1 unit = 1 meter. Track descends toward −Z.
 */
export interface TrackSpec {
  /** Segment width (m). */
  width: number;
  /** Box thickness (m). */
  thickness: number;
  /** Centerline waypoints; consecutive pairs define segments. */
  points: Vec3[];
}

const DEG = Math.PI / 180;

/** Next waypoint `horizontalLength` meters ahead (−Z) at the given slope. */
function descend(from: Vec3, angleDeg: number, horizontalLength: number): Vec3 {
  return {
    x: from.x,
    y: from.y - Math.tan(angleDeg * DEG) * horizontalLength,
    z: from.z - horizontalLength,
  };
}

const start: Vec3 = { x: 0, y: 10, z: 0 };

export const GRAYBOX_TRACK: TrackSpec = (() => {
  const p1 = descend(start, 8, 40); // início suave
  const p2 = descend(p1, 18, 120); // encosta longa
  const p3 = descend(p2, 0, 30); // trecho plano
  const p4 = descend(p3, -20, 8); // rampa (sobe)
  const p5 = descend(p4, 0, 42); // zona de pouso
  const p6 = descend(p5, -20, 60); // run-out ascendente: contém o jogador na bacia final
  return { width: 10, thickness: 1, points: [start, p1, p2, p3, p4, p5, p6] };
})();

/** Player spawn, slightly above the starter slope surface. */
export const TRACK_SPAWN: Vec3 = { x: 0, y: start.y - 3 * Math.tan(8 * DEG) + 1.2, z: -3 };

export interface TrackSegment {
  /** Cuboid center. */
  center: Vec3;
  rotation: Quat;
  halfExtents: Vec3;
  /** Slope angle in degrees (for render shading alternation). */
  pitchDeg: number;
}

/**
 * Pure segment geometry: rotated cuboids whose top faces pass exactly through
 * the waypoints (C0-continuous surface). Consumed by physics (colliders) and
 * render (meshes) alike.
 */
export function buildTrackSegments(spec: TrackSpec = GRAYBOX_TRACK): TrackSegment[] {
  const segments: TrackSegment[] = [];
  for (let i = 0; i < spec.points.length - 1; i++) {
    const a = spec.points[i]!;
    const b = spec.points[i + 1]!;
    const dy = b.y - a.y;
    const horizontal = Math.hypot(b.z - a.z, b.x - a.x);
    const length3d = Math.hypot(horizontal, dy);
    // Surface normal via rotation α around X: N = (0, cos α, sin α) and
    // N·dir = 0 ⇒ α = atan2(dy, horizontal). Descending toward −Z gives
    // α < 0 (normal tilts toward −Z, downhill −Z); the ramp gives α > 0.
    const pitch = Math.atan2(dy, horizontal);
    const rotation = quatFromAxisAngle({ x: 1, y: 0, z: 0 }, pitch);
    const normalY = Math.cos(pitch);
    const normalZ = Math.sin(pitch);
    const half = spec.thickness / 2;
    segments.push({
      center: {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2 - normalY * half,
        z: (a.z + b.z) / 2 - normalZ * half,
      },
      rotation,
      halfExtents: { x: spec.width / 2, y: half, z: length3d / 2 },
      pitchDeg: (pitch * 180) / Math.PI,
    });
  }
  return segments;
}

/** Physics world setup for the live game: track colliders + player body. */
export function createGrayboxTrack(physics: PhysicsWorld): ArenaHandles {
  let ground: BodyHandle | null = null;
  for (const segment of buildTrackSegments()) {
    ground = physics.createBody({
      bodyType: 'fixed',
      shape: { kind: 'cuboid', halfExtents: segment.halfExtents },
      position: segment.center,
      rotation: segment.rotation,
      // ADR-010: zero contact friction — grip belongs to the snowboard model.
      friction: 0,
    });
  }

  const player = physics.createBody({
    bodyType: 'dynamic',
    shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
    position: TRACK_SPAWN,
    lockRotations: true,
    linearDamping: 0,
    friction: 0,
    restitution: 0,
  });

  return { ground, player, spawn: TRACK_SPAWN };
}
