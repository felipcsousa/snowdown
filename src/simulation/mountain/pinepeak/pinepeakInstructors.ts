import type { Vec3 } from '../../state/Vec3';
import { VILLAGE } from './pinepeakLayout';
import type { PinePeakTerrain } from './pinepeakTerrain';

/**
 * Where the instructors wait: at the side of a piste, a few metres below the
 * "back to the start" spot and above the start gate, so a lesson begins where
 * a descent begins. Simulation data (the game layer offers the lesson by
 * distance); the renderer stands a figure on the same spot.
 */
export interface InstructorSpot {
  /** Lesson taught here (see game/Lesson.ts). */
  lessonId: string;
  pisteId: string;
  /** On the snow. */
  position: Vec3;
  /** The point of the piste the instructor is turned to. */
  faces: { x: number; z: number };
}

const SPOTS: ReadonlyArray<{ lessonId: string; pisteId: string; side: 1 | -1 }> = [
  { lessonId: 'fundamentos', pisteId: 'lake-route', side: 1 },
  { lessonId: 'park', pisteId: 'village-descent', side: -1 },
  { lessonId: 'avancado', pisteId: 'ridge-run', side: 1 },
];
/** Arc length from the top of the piste (m) and how far off its centre line. */
const ALONG_M = 30;
const EDGE_INSET_M = 6;

/**
 * The lodge's door, on the plaza side of the village's central lodge (which
 * stands 60 m south of the plaza's centre, 16 m deep, facing north): where a
 * day ends.
 */
export function placeLodgeDoor(terrain: PinePeakTerrain): Vec3 {
  const x = VILLAGE.x;
  const z = VILLAGE.z - 44;
  return { x, y: terrain.heightAt(x, z), z };
}

/** The heliski guide: on the plaza, a few steps from the lodge's door. */
export function placeGuide(terrain: PinePeakTerrain): Vec3 {
  const x = VILLAGE.x + 11;
  const z = VILLAGE.z - 42;
  return { x, y: terrain.heightAt(x, z), z };
}

export function placeInstructors(terrain: PinePeakTerrain): InstructorSpot[] {
  const spots: InstructorSpot[] = [];
  for (const spot of SPOTS) {
    const profile = terrain.pisteProfiles.find((p) => p.id === spot.pisteId);
    if (!profile) continue;
    const i = Math.max(
      1,
      profile.samples.findIndex((s) => s.s >= ALONG_M),
    );
    const at = profile.samples[i]!;
    const before = profile.samples[i - 1]!;
    const len = Math.hypot(at.x - before.x, at.z - before.z) || 1;
    // Left-hand normal of the travel direction, scaled to the piste's edge.
    const nx = (-(at.z - before.z) / len) * spot.side;
    const nz = ((at.x - before.x) / len) * spot.side;
    const off = profile.halfWidth - EDGE_INSET_M;
    const x = at.x + nx * off;
    const z = at.z + nz * off;
    spots.push({
      lessonId: spot.lessonId,
      pisteId: spot.pisteId,
      position: { x, y: terrain.heightAt(x, z), z },
      faces: { x: at.x, z: at.z },
    });
  }
  return spots;
}
