import { STAMP_LABEL, stampId, type StampKind } from './runFacts';
import { DEFAULT_JACKET_ID, type Profile } from './Profile';

/**
 * The wardrobe: the jackets as authored, how each is earned — the sentence
 * derived from the unlock struct, so it can never drift from what actually
 * unlocks it — and the unlock rule itself, a pure function over the profile
 * (Profile is the single state owner; the notebook only wears the result).
 */

export interface Jacket {
  id: string;
  name: string;
  /** sRGB colour; null keeps the rider's own orange. */
  color: number | null;
  /** How to earn it, in the player's words — derived from `unlock`. */
  how: string;
  /** Stamp that unlocks it, or a stamp count ('all' = every stamp). */
  unlock:
    { stamp: string } | { count: number | 'all' } | { events: number } | { heliski: true } | null;
}

/** Piste name for prose, from its id ('lake-route' → 'Lake Route'). */
function pisteNameInProse(pisteId: string): string {
  return pisteId
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * How to earn a jacket, in the player's words — derived from the unlock
 * struct, so the sentence can never drift from what actually unlocks it.
 */
export function howToUnlock(unlock: Jacket['unlock']): string {
  if (unlock === null) return 'Sua de saída';
  if ('stamp' in unlock) {
    // A stamp id is `${pisteId}:${kind}` (stampId): the prose names both.
    const at = unlock.stamp.lastIndexOf(':');
    const kind = unlock.stamp.slice(at + 1) as StampKind;
    return `${STAMP_LABEL[kind]} na ${pisteNameInProse(unlock.stamp.slice(0, at))}`;
  }
  if ('events' in unlock) return `Vença ${unlock.events} eventos do dia`;
  if ('heliski' in unlock) return 'Seja liberado pelo guia de heliski';
  return unlock.count === 'all' ? 'Complete o caderno' : `Ganhe ${unlock.count} carimbos`;
}

/** The jackets as authored: everything but the prose, which is derived. */
type JacketData = Omit<Jacket, 'how'>;

/** No jacket repeats a crowd colour: the player stays readable in a queue. */
const JACKETS_DATA: readonly JacketData[] = [
  { id: DEFAULT_JACKET_ID, name: 'Laranja PinePeak', color: null, unlock: null },
  { id: 'limao', name: 'Verde-limão', color: 0xa6e22e, unlock: { count: 3 } },
  {
    id: 'lago',
    name: 'Turquesa do Lago',
    color: 0x19d3c5,
    unlock: { stamp: stampId('lake-route', 'clean') },
  },
  {
    id: 'park',
    name: 'Magenta do Park',
    color: 0xe0218a,
    unlock: { stamp: stampId('village-descent', 'style') },
  },
  {
    id: 'ridge',
    name: 'Carmim da Ridge',
    color: 0xc8102e,
    unlock: { stamp: stampId('ridge-run', 'medal') },
  },
  { id: 'noite', name: 'Azul-noite', color: 0x1b2a6b, unlock: { events: 3 } },
  { id: 'expedicao', name: 'Prata de Expedição', color: 0xb8c4cc, unlock: { heliski: true } },
  { id: 'guia', name: 'Branco de Guia', color: 0xf4f6fa, unlock: { count: 'all' } },
];

export const JACKETS: readonly Jacket[] = JACKETS_DATA.map((jacket) => ({
  ...jacket,
  how: howToUnlock(jacket.unlock),
}));

/** What the unlock rule reads off the profile (Profile is the state owner). */
export type WardrobeState = Pick<Profile, 'stamps' | 'eventsWon' | 'heliski'>;

/** Is this jacket wearable? Pure: read off the profile's own progress. */
export function jacketUnlocked(state: WardrobeState, id: string, stampTotal: number): boolean {
  const jacket = JACKETS.find((j) => j.id === id);
  if (!jacket) return false;
  const unlock = jacket.unlock;
  if (unlock === null) return true;
  if ('stamp' in unlock) return state.stamps.includes(unlock.stamp);
  if ('events' in unlock) return state.eventsWon >= unlock.events;
  if ('heliski' in unlock) return state.heliski;
  const min = unlock.count === 'all' ? stampTotal : unlock.count;
  return stampTotal > 0 && state.stamps.length >= min;
}

/** Every wearable jacket, in authored order. */
export function unlockedJackets(state: WardrobeState, stampTotal: number): Jacket[] {
  return JACKETS.filter((j) => jacketUnlocked(state, j.id, stampTotal));
}
