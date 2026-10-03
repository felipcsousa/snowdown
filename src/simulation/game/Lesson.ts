import type { PlayerState } from '../state/PlayerState';
import type { TrickLanding } from '../systems/TrickSystem';
import { CARVE_SKID_MAX } from '../runs/RunStats';

/**
 * Lessons: an instructor names a technique, the rider does it, and every
 * failed try gets one sentence about what was actually observed. Reading the
 * instruction passes nothing — each step is passed by the rider's own
 * motion, measured from the simulation's outputs. Lessons never unlock a
 * move (the rider can always do everything); they certify it.
 *
 * Pure and deterministic like GameSession: fed the player state and the
 * landed tricks once per frame.
 */

export type LessonStepSpec =
  /** Change edge `turns` times inside `windowSec`, each turn really edged. */
  | { kind: 'linked-turns'; turns: number; windowSec: number }
  /** Hold a carve (edged, barely skidding, moving) for `holdSec` in a row. */
  | { kind: 'carve'; holdSec: number; minSpeedMs: number }
  /** From `fromSpeedMs` or faster, brake to a stop within `withinSec`. */
  | { kind: 'stop'; fromSpeedMs: number; withinSec: number }
  /** Land a jump with at least `minAirSec` of air. */
  | { kind: 'air'; minAirSec: number }
  /** Land a jump holding a grab for `minGrabSec`. */
  | { kind: 'grab'; minGrabSec: number }
  /** Land a jump stomped, or at least this well. */
  | { kind: 'landing'; minQuality: number }
  /** Land a jump after spinning at least `minDeg`. */
  | { kind: 'spin'; minDeg: number };

export interface LessonStep {
  title: string;
  /** What to do, in the instructor's voice (kept in sync with `spec` by the
   *  Lesson catalogue test: `instructionFor` derives it from the spec). */
  instruction: string;
  spec: LessonStepSpec;
}

/**
 * The instruction a step shows, derived from its spec so the prose can never
 * silently drift from what the judge actually asks (the catalogue test pins
 * every stored `instruction` against this). A kind may have two voices,
 * chosen from the spec itself, never from the lesson: the carve names its
 * speed gate only when it is the point of the step (10 m/s up), the linked
 * turns name the window only when it is tight (under 4 s per turn).
 */
export function instructionFor(spec: LessonStepSpec): string {
  switch (spec.kind) {
    case 'linked-turns':
      return spec.windowSec / spec.turns >= 4
        ? `Faça ${spec.turns} curvas seguidas, trocando de borda sem parar entre elas.`
        : `Faça ${spec.turns} trocas de borda em ${spec.windowSec} segundos, sem cair.`;
    case 'carve': {
      const kmh = Math.round(spec.minSpeedMs * 3.6);
      return spec.minSpeedMs >= 10
        ? `Segure uma curva na borda por ${spec.holdSec} segundos acima de ${kmh} km/h.`
        : `Segure uma curva na borda por ${spec.holdSec} segundos, sem derrapar.`;
    }
    case 'stop':
      return `Ganhe velocidade e freie até parar em menos de ${spec.withinSec} segundos.`;
    case 'air':
      return 'Segure o salto para carregar e solte na ponta do kicker.';
    case 'grab': {
      const hold = spec.minGrabSec < 1 ? 'meio segundo' : `${spec.minGrabSec} segundos`;
      return `No ar, segure o grab por ${hold} e solte antes de pousar.`;
    }
    case 'landing':
      return 'Pouse alinhado com a descida, sem girar no toque.';
    case 'spin':
      return `Gire ${spec.minDeg}° num salto e pouse de pé.`;
  }
}

export interface LessonDefinition {
  id: string;
  name: string;
  instructor: string;
  /** Where the instructor waits, for the notebook ("topo da Lake Route"). */
  where: string;
  steps: readonly LessonStep[];
}

export const LESSONS: readonly LessonDefinition[] = [
  {
    id: 'fundamentos',
    name: 'Fundamentos',
    instructor: 'Lia',
    where: 'largada da Lake Route',
    steps: [
      {
        title: 'Curvas ligadas',
        instruction: 'Faça 4 curvas seguidas, trocando de borda sem parar entre elas.',
        spec: { kind: 'linked-turns', turns: 4, windowSec: 20 },
      },
      {
        title: 'Carve limpo',
        instruction: 'Segure uma curva na borda por 3 segundos, sem derrapar.',
        spec: { kind: 'carve', holdSec: 3, minSpeedMs: 6 },
      },
      {
        title: 'Frenagem',
        instruction: 'Ganhe velocidade e freie até parar em menos de 4 segundos.',
        spec: { kind: 'stop', fromSpeedMs: 8, withinSec: 4 },
      },
    ],
  },
  {
    id: 'park',
    name: 'Primeiros voos',
    instructor: 'Teo',
    where: 'largada da Village Descent',
    steps: [
      {
        title: 'Pop carregado',
        instruction: 'Segure o salto para carregar e solte na ponta do kicker.',
        spec: { kind: 'air', minAirSec: 0.8 },
      },
      {
        title: 'Grab',
        instruction: 'No ar, segure o grab por meio segundo e solte antes de pousar.',
        spec: { kind: 'grab', minGrabSec: 0.5 },
      },
      {
        title: 'Pouso firme',
        instruction: 'Pouse alinhado com a descida, sem girar no toque.',
        spec: { kind: 'landing', minQuality: 0.7 },
      },
    ],
  },
  {
    id: 'avancado',
    name: 'Linha de expedição',
    instructor: 'Bento',
    where: 'largada da Ridge Run',
    steps: [
      {
        title: 'Carve em velocidade',
        instruction: 'Segure uma curva na borda por 4 segundos acima de 45 km/h.',
        spec: { kind: 'carve', holdSec: 4, minSpeedMs: 12.5 },
      },
      {
        title: 'Curvas rápidas',
        instruction: 'Faça 6 trocas de borda em 15 segundos, sem cair.',
        spec: { kind: 'linked-turns', turns: 6, windowSec: 15 },
      },
      {
        title: 'Giro completo',
        instruction: 'Gire 360° num salto e pouse de pé.',
        spec: { kind: 'spin', minDeg: 360 },
      },
    ],
  },
];

/** The lesson the heliski guide asks for. */
export const ADVANCED_LESSON_ID = 'avancado';

export function lessonById(id: string): LessonDefinition | null {
  return LESSONS.find((lesson) => lesson.id === id) ?? null;
}

/** Edge angle (deg) from which a turn counts as edged. */
const TURN_EDGE_DEG = 10;
/** Slower than this the board is drifting, not turning (m/s). */
const TURN_MIN_SPEED_MS = 3;
/** A carve streak shorter than this ended too early to comment on (s). */
const CARVE_COMMENT_SEC = 0.8;
/** Brake input that counts as braking, and the speed that counts as stopped. */
const BRAKE_INPUT = 0.5;
const STOPPED_MS = 1;
/** A landing shorter than this was a bump, not a try (s). */
const TRY_MIN_AIR_SEC = 0.3;

/** What the lesson HUD shows. */
export interface LessonView {
  lessonName: string;
  instructor: string;
  stepIndex: number;
  stepCount: number;
  title: string;
  instruction: string;
  /** 0..1 toward passing the current step. */
  progress: number;
  /** The instructor's last remark about a failed try ('' = none yet). */
  feedback: string;
}

export type LessonEvent =
  | { kind: 'step-passed'; title: string }
  | { kind: 'feedback'; text: string }
  | { kind: 'completed' };

/** One lesson being taken: steps in order, each passed by doing it. */
export class LessonRun {
  private stepIndex = 0;
  private progress = 0;
  private feedback = '';
  // linked-turns
  private turns = 0;
  private windowSec = 0;
  private lastSide: 'heel' | 'toe' | null = null;
  // carve
  private carveSec = 0;
  // stop
  private brakeSec = -1;
  private wasFallen = false;

  constructor(readonly lesson: LessonDefinition) {}

  get done(): boolean {
    return this.stepIndex >= this.lesson.steps.length;
  }

  get view(): LessonView {
    const step = this.lesson.steps[Math.min(this.stepIndex, this.lesson.steps.length - 1)]!;
    return {
      lessonName: this.lesson.name,
      instructor: this.lesson.instructor,
      stepIndex: Math.min(this.stepIndex, this.lesson.steps.length - 1),
      stepCount: this.lesson.steps.length,
      title: step.title,
      instruction: instructionFor(step.spec),
      progress: this.progress,
      feedback: this.feedback,
    };
  }

  /**
   * Per frame, after the simulation stepped. `brake` is the brake input
   * (0..1); `landings` are the tricks landed this frame (not consumed).
   */
  update(
    player: Readonly<PlayerState>,
    brake: number,
    landings: readonly TrickLanding[],
    dtSec: number,
  ): LessonEvent[] {
    const events: LessonEvent[] = [];
    if (this.done) return events;
    const step = this.lesson.steps[this.stepIndex]!;
    const fell = player.condition === 'FALLEN' && !this.wasFallen;
    this.wasFallen = player.condition === 'FALLEN';
    const speed = Math.hypot(player.velocity.x, player.velocity.z);
    const verdict = this.judge(step.spec, player, speed, brake, landings, fell, dtSec);
    if (verdict === true) {
      events.push({ kind: 'step-passed', title: step.title });
      this.stepIndex += 1;
      this.resetStep();
      this.feedback = '';
      if (this.done) events.push({ kind: 'completed' });
    } else if (typeof verdict === 'string') {
      this.feedback = verdict;
      events.push({ kind: 'feedback', text: verdict });
    }
    return events;
  }

  private resetStep(): void {
    this.progress = 0;
    this.turns = 0;
    this.windowSec = 0;
    this.lastSide = null;
    this.carveSec = 0;
    this.brakeSec = -1;
  }

  /** true = passed; a string = a failed try and what went wrong; null = keep going. */
  private judge(
    spec: LessonStepSpec,
    player: Readonly<PlayerState>,
    speed: number,
    brake: number,
    landings: readonly TrickLanding[],
    fell: boolean,
    dtSec: number,
  ): true | string | null {
    switch (spec.kind) {
      case 'linked-turns':
        return this.judgeTurns(spec, player, speed, fell, dtSec);
      case 'carve':
        return this.judgeCarve(spec, player, speed, fell, dtSec);
      case 'stop':
        return this.judgeStop(spec, player, speed, brake, fell, dtSec);
      case 'air':
      case 'grab':
      case 'landing':
      case 'spin':
        return this.judgeLanding(spec, landings);
    }
  }

  private judgeTurns(
    spec: Extract<LessonStepSpec, { kind: 'linked-turns' }>,
    player: Readonly<PlayerState>,
    speed: number,
    fell: boolean,
    dtSec: number,
  ): true | string | null {
    if (fell) {
      this.resetStep();
      return 'Caiu na troca de borda: entre na curva mais devagar.';
    }
    const board = player.board;
    const edged =
      player.grounded &&
      speed >= TURN_MIN_SPEED_MS &&
      board.edgeSide !== 'none' &&
      Math.abs(board.edgeAngleDeg) >= TURN_EDGE_DEG;
    if (edged && board.edgeSide !== this.lastSide) {
      // The first edge opens the window; every change after it is a turn.
      if (this.lastSide !== null) this.turns += 1;
      else this.windowSec = 0;
      this.lastSide = board.edgeSide as 'heel' | 'toe';
    }
    if (this.lastSide !== null) this.windowSec += dtSec;
    this.progress = Math.min(1, this.turns / spec.turns);
    if (this.turns >= spec.turns) return true;
    if (this.windowSec > spec.windowSec) {
      const made = this.turns;
      this.resetStep();
      return `Foram ${made} de ${spec.turns} curvas: troque de borda sem esperar a prancha parar.`;
    }
    return null;
  }

  private judgeCarve(
    spec: Extract<LessonStepSpec, { kind: 'carve' }>,
    player: Readonly<PlayerState>,
    speed: number,
    fell: boolean,
    dtSec: number,
  ): true | string | null {
    const board = player.board;
    const edged = board.edgeSide !== 'none' && Math.abs(board.edgeAngleDeg) >= TURN_EDGE_DEG;
    const clean = board.skidRatio <= CARVE_SKID_MAX;
    const fast = speed >= spec.minSpeedMs;
    if (player.grounded && edged && clean && fast && !fell) {
      this.carveSec += dtSec;
      this.progress = Math.min(1, this.carveSec / spec.holdSec);
      return this.carveSec >= spec.holdSec ? true : null;
    }
    const held = this.carveSec;
    this.carveSec = 0;
    this.progress = 0;
    if (held < CARVE_COMMENT_SEC) return null;
    const sec = held.toFixed(1);
    if (fell)
      return `Caiu depois de ${sec} s na borda: incline menos e olhe para a saída da curva.`;
    if (!player.grounded)
      return `Saiu do chão depois de ${sec} s: absorva o relevo com os joelhos.`;
    if (!clean) return `Derrapou depois de ${sec} s: incline a prancha antes de apertar a curva.`;
    if (!fast) return `Perdeu velocidade depois de ${sec} s: aponte mais para a descida.`;
    return `Soltou a borda depois de ${sec} s: mantenha a pressão até o fim da curva.`;
  }

  private judgeStop(
    spec: Extract<LessonStepSpec, { kind: 'stop' }>,
    player: Readonly<PlayerState>,
    speed: number,
    brake: number,
    fell: boolean,
    dtSec: number,
  ): true | string | null {
    if (fell) {
      this.brakeSec = -1;
      this.progress = 0;
      return 'Caiu freando: mantenha o peso no centro da prancha.';
    }
    const braking = brake >= BRAKE_INPUT && player.grounded;
    if (this.brakeSec < 0) {
      // Not braking yet: the try starts fast enough, on the brake.
      this.progress = Math.min(0.5, (speed / spec.fromSpeedMs) * 0.5);
      if (braking) {
        if (speed >= spec.fromSpeedMs) this.brakeSec = 0;
        else if (speed > TURN_MIN_SPEED_MS) {
          return `Freou a ${Math.round(speed * 3.6)} km/h: ganhe mais velocidade antes (${Math.round(spec.fromSpeedMs * 3.6)} km/h).`;
        }
      }
      return null;
    }
    this.brakeSec += dtSec;
    this.progress = 0.5 + Math.min(0.5, (1 - speed / spec.fromSpeedMs) * 0.5);
    if (speed <= STOPPED_MS) return true;
    const took = this.brakeSec;
    if (!braking) {
      this.brakeSec = -1;
      return `Soltou o freio a ${Math.round(speed * 3.6)} km/h: segure até parar.`;
    }
    if (took > spec.withinSec) {
      this.brakeSec = -1;
      return `Ainda a ${Math.round(speed * 3.6)} km/h depois de ${spec.withinSec} s: gire a prancha de lado para frear mais forte.`;
    }
    return null;
  }

  private judgeLanding(
    spec: Extract<LessonStepSpec, { kind: 'air' | 'grab' | 'landing' | 'spin' }>,
    landings: readonly TrickLanding[],
  ): true | string | null {
    let remark: string | null = null;
    for (const landing of landings) {
      // Box slides and bumps are not tries at a jump.
      if (landing.slideSec > 0 || landing.airtimeSec < TRY_MIN_AIR_SEC) continue;
      if (!landing.clean) {
        remark = `Caiu no pouso${landing.notes.length > 0 ? ` (${landing.notes.join(', ')})` : ''}: pare de girar antes de tocar a neve.`;
        continue;
      }
      if (spec.kind === 'air') {
        if (landing.airtimeSec >= spec.minAirSec) return true;
        remark = `Voo de ${landing.airtimeSec.toFixed(1)} s: carregue o salto por mais tempo e solte na ponta do kicker.`;
      } else if (spec.kind === 'grab') {
        if (landing.grabSec >= spec.minGrabSec) return true;
        remark =
          landing.grabSec <= 0
            ? 'Não houve grab: aperte agachar assim que sair do kicker.'
            : `Grab de ${landing.grabSec.toFixed(1)} s: segure um pouco mais antes de soltar.`;
      } else if (spec.kind === 'spin') {
        if (landing.spinDeg >= spec.minDeg) return true;
        remark =
          landing.spinDeg > 0
            ? `Girou ${landing.spinDeg}°: segure a direção por mais tempo no ar.`
            : 'Não completou o giro: vire a prancha antes de sair do kicker e segure a direção no ar.';
      } else {
        if (landing.grade === 'stomped' || landing.quality >= spec.minQuality) return true;
        remark = `Pouso instável${landing.notes.length > 0 ? ` (${landing.notes.join(', ')})` : ''}: alinhe a prancha com a descida antes de tocar.`;
      }
    }
    return remark;
  }
}
