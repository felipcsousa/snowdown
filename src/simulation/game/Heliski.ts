import { ADVANCED_LESSON_ID, lessonById } from './Lesson';
import { stampId } from './runFacts';

/** The piste the heliski guide judges the rider on. */
export const HELISKI_PISTE_ID = 'ridge-run';

/**
 * What the heliski guide asks for: mastery proved on the mountain, never
 * bought. The black run is the yardstick — a medal on it, a clean line on
 * it, and the advanced lesson. Pure: read off the profile's stamps and
 * lessons (stamp ids follow the stampId convention).
 */
export function heliskiRequirements(
  stamps: readonly string[],
  lessons: readonly string[],
): Array<{ label: string; done: boolean }> {
  const lesson = lessonById(ADVANCED_LESSON_ID)!;
  return [
    {
      label: `Aula "${lesson.name}" com ${lesson.instructor}`,
      done: lessons.includes(lesson.id),
    },
    { label: 'Medalha na Ridge Run', done: stamps.includes(stampId(HELISKI_PISTE_ID, 'medal')) },
    { label: 'Linha limpa na Ridge Run', done: stamps.includes(stampId(HELISKI_PISTE_ID, 'clean')) },
  ];
}

/** The gate itself: every requirement met (the guide clears the rider once). */
export function heliskiGateOpen(stamps: readonly string[], lessons: readonly string[]): boolean {
  return heliskiRequirements(stamps, lessons).every((r) => r.done);
}
