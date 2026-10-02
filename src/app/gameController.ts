import { RideGuide } from '../ui/RideGuide';
import type { RiderStance } from '../simulation/game/GameSession';
import type { Simulation } from '../simulation/Simulation';
import type {
  MountainDefinition,
  SpawnPointDefinition,
} from '../simulation/mountain/MountainDefinition';
import { retrySpawnId } from '../simulation/mountain/pinepeak/pinepeakMountain';
import { LiftPath } from '../simulation/mountain/LiftPath';
import {
  GameSession,
  medalFor,
  type RunResult,
  type ToastTone,
} from '../simulation/game/GameSession';
import { JACKETS, Notebook } from '../simulation/game/Notebook';
import { LESSONS, LessonRun, lessonById } from '../simulation/game/Lesson';
import { LessonHud } from '../ui/LessonHud';
import { LodgeOverlay, type LodgeView } from '../ui/LodgeOverlay';
import { GuideOverlay } from '../ui/GuideOverlay';
import type { Vec3 } from '../simulation/state/Vec3';
import { CHAIRS_PER_DAY, VacationClock } from '../simulation/game/VacationClock';
import { WEATHER_INFO, weatherFor, type Weather } from '../simulation/game/Weather';
import {
  POWDER_MIN_SPEED_MS,
  eventFor,
  eventOpen,
  eventWindowLabel,
  runWinsEvent,
  type DayEvent,
} from '../simulation/game/DayEvent';
import {
  createProfile,
  mergeLegacyRecords,
  normalizeProfile,
  type ProfileStore,
} from '../simulation/game/Profile';
import type { NotebookView, TodayView } from '../ui/notebookView';
import { formatRunTime } from '../simulation/format';
import { GameHud } from '../ui/GameHud';
import { TrailMapOverlay, type TrailMapLegend } from '../ui/TrailMapOverlay';
import { buildGameHudModel } from '../ui/gameHudModel';
import type { Renderer } from '../render/Renderer';
import { PLAYER_JACKET_COLOR } from '../render/objects/jacketRecolour';
import type { PinePeakBundle } from './pinepeakBundle';

const PROFILE_KEY = 'pinepeak.profile';
/** Pre-profile saves kept one key per piste; folded in on every load. */
const legacyRecordKey = (pisteId: string): string => `pinepeak.best.${pisteId}`;

/**
 * The vacation profile in the browser (best effort): a blocked or full
 * storage keeps the progress for the session only.
 */
function localProfileStore(pisteIds: readonly string[]): ProfileStore {
  return {
    load() {
      let profile = createProfile();
      try {
        const raw: unknown = JSON.parse(window.localStorage.getItem(PROFILE_KEY) ?? 'null');
        // A new vacation draws its own calendar of weather and events.
        profile = normalizeProfile(raw, (Math.random() * 0x100000000) >>> 0);
        const hadSeed = (raw as { seed?: unknown } | null)?.seed === profile.seed;
        const legacy: Record<string, number | null> = {};
        for (const id of pisteIds) {
          const raw = window.localStorage.getItem(legacyRecordKey(id));
          legacy[id] = raw === null ? null : Number(raw);
        }
        if (mergeLegacyRecords(profile, legacy) || !hadSeed) this.save(profile);
      } catch {
        // Unreadable storage or a damaged save: start from what parsed.
      }
      return profile;
    },
    save(profile) {
      try {
        window.localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
      } catch {
        // Storage unavailable (private mode): progress lives for the session only.
      }
    },
  };
}

/** A lesson is offered this close to its instructor, at walking pace. */
const LESSON_OFFER_RADIUS_M = 9;
const LESSON_OFFER_SPEED_MS = 4;
const LODGE_OFFER_RADIUS_M = 8;
const GUIDE_OFFER_RADIUS_M = 5;

export interface GameControllerDeps {
  container: HTMLElement;
  definition: MountainDefinition;
  renderer: Renderer;
  /** Game content of the active mountain; undefined on fixture worlds
   *  (the session still runs — unscored — so tricks/toasts keep working). */
  content: PinePeakBundle['game'];
  /** Rider's front foot (names frontside/backside spins). */
  stance?: RiderStance;
  onFeedback?: (tone: ToastTone) => void;
  /** A modal of the game layer (trail map, lodge) opened or closed. */
  onMapChange?: (open: boolean) => void;
  /** The day changed by a cut (a night's sleep): the light should follow. */
  onDayChange?: () => void;
}

/**
 * The game layer controller: owns the GameSession (scoring, combos, pickups,
 * records), the player HUD and the trail-map overlay. GameApp stays a pure
 * orchestrator — one update() per frame and one hook per finished run; every
 * gameplay rule lives in GameSession, every presentation rule in the views.
 */
export class GameController {
  private readonly hud: GameHud;
  private readonly guide: RideGuide;
  private readonly session: GameSession;
  private readonly notebook: Notebook;
  private readonly trailMap: TrailMapOverlay | null = null;
  private readonly content: PinePeakBundle['game'];
  private readonly definition: MountainDefinition;
  private readonly renderer: Renderer;
  /** Legend rows for lifts don't change: computed once from the definition. */
  private readonly liftLegend: TrailMapLegend['lifts'];
  private readonly lessonHud: LessonHud;
  private readonly clock: VacationClock;
  private readonly lodge: LodgeOverlay;
  private readonly heliGuide: GuideOverlay;
  /** The event of the day (null on worlds without pistes), cached per day. */
  private event: DayEvent | null = null;
  private eventOfDay = 0;
  /** Seconds ridden off-piste today (the powder event's progress). */
  private powderSec = 0;
  /** The lesson being taken (null = none). */
  private lesson: LessonRun | null = null;
  private lastRunIndex = 0;
  private readonly onFeedback: GameControllerDeps['onFeedback'];

  constructor(deps: GameControllerDeps) {
    const { definition, content } = deps;
    this.onFeedback = deps.onFeedback;
    this.definition = definition;
    this.content = content;
    this.renderer = deps.renderer;
    const pistes = content?.pistes ?? [];
    const tokens = content?.tokens ?? [];
    this.notebook = new Notebook(
      pistes,
      tokens,
      localProfileStore(pistes.map((piste) => piste.id)),
    );
    this.session = new GameSession(pistes, tokens, this.notebook.records);
    this.renderer.setJacket(this.notebook.jacket.color);
    // FS/BS depend on the front foot.
    if (deps.stance) this.session.setStance(deps.stance);
    // Start boards show the personal bests.
    this.renderer.setPisteRecords((id) => this.notebook.records.best(id));
    this.hud = new GameHud(deps.container);
    this.guide = new RideGuide(deps.container);
    this.lessonHud = new LessonHud(deps.container);
    this.clock = new VacationClock(this.notebook.clockState, this.notebook.save);
    this.heliGuide = new GuideOverlay(deps.container, {
      view: () => ({
        requirements: this.notebook.heliskiRequirements(),
        cleared: this.notebook.heliskiCleared,
      }),
      changed: (open) => deps.onMapChange?.(open),
    });
    this.lodge = new LodgeOverlay(deps.container, {
      view: () => this.lodgeView(),
      sleep: () => {
        this.clock.sleep();
        this.announceDay();
        deps.onDayChange?.();
      },
      changed: (open) => deps.onMapChange?.(open),
    });
    this.liftLegend = definition.lifts.map((lift) => {
      const lengthM = new LiftPath(lift.path).totalLength;
      return {
        name: lift.name,
        lengthM,
        rideMin: lengthM / lift.speedMetersPerSecond / 60,
      };
    });
    if (content) {
      this.trailMap = new TrailMapOverlay(
        deps.container,
        () => content.trailMap(),
        () => this.trailMapLegend(),
        deps.onMapChange,
      );
    }
  }

  /** The HUD's contextual prompt element: the offer channel the touch
   *  controls' context button reads (null-safe there when no HUD exists). */
  get promptElement(): HTMLElement {
    return this.hud.promptElement;
  }

  /** Per-frame: drains tricks/pickups/run starts and draws the player HUD. */
  update(sim: Simulation, frameDeltaSec: number): void {
    const state = sim.state;
    const offer =
      this.updateLodge(sim) ?? this.updateGuide(sim) ?? this.updateLesson(sim, frameDeltaSec);
    for (const landing of sim.trickLandings) this.session.onTrickLanding(landing);
    sim.trickLandings.length = 0;
    const run = state.run;
    if (run.index !== this.lastRunIndex && run.status === 'RUNNING' && run.startRegionId) {
      this.lastRunIndex = run.index;
      this.session.onRunStarted(run.startRegionId);
      this.onFeedback?.('info');
    }
    this.session.update(state.player, frameDeltaSec, state.transport.status === 'RIDING');
    this.updatePowder(state, frameDeltaSec);
    for (const token of this.session.pickups) {
      const stamp = this.notebook.onFlake(token);
      if (stamp) {
        this.clock.note('stamps');
        this.session.toast(`Carimbo · ${stamp.label}`, this.pisteName(stamp.pisteId), 'medal');
        this.onFeedback?.('medal');
      }
    }
    this.session.pickups.length = 0;
    this.renderer.setCollectedTokens(this.session.collected);
    const runPiste =
      run.status === 'RUNNING' && run.startRegionId
        ? this.session.pisteByStart(run.startRegionId)
        : null;
    const model = buildGameHudModel({
      state,
      definition: this.definition,
      score: this.session.score,
      combo: this.session.combo,
      tokensGot: this.session.collected.size,
      tokensTotal: this.session.tokenTotal,
      runPiste,
      altitude: this.content?.altitude ?? { baseM: 0, scale: 1 },
      interactOffer: offer,
    });
    this.hud.update(model);
    this.guide.update(sim.input, frameDeltaSec, !!model.prompt);
    const tones = new Set(this.session.toasts.map((toast) => toast.tone));
    // One sound per priority tier per frame; rewards never stack with pickups.
    const priority = ['medal', 'trick', 'fail', 'pickup'] as const;
    const tone = priority.find((t) => tones.has(t));
    if (tone && tone !== 'medal') this.onFeedback?.(tone);
    this.hud.pushToasts(this.session.toasts);
    this.session.toasts.length = 0;
    const p = state.player;
    this.trailMap?.update(p.position.x, p.position.z, Math.atan2(p.velocity.x, -p.velocity.z));
  }

  /** The powder event: seconds really ridden off the pistes. */
  private updatePowder(state: Simulation['state'], frameDeltaSec: number): void {
    const event = this.openEvent();
    if (event?.kind !== 'powder') return;
    const p = state.player;
    const riding =
      state.transport.status === 'RIDING' && p.condition === 'RIDING' && p.grounded && !p.onFoot;
    if (
      !riding ||
      !state.piste.offPiste ||
      Math.hypot(p.velocity.x, p.velocity.z) < POWDER_MIN_SPEED_MS
    ) {
      return;
    }
    this.powderSec += frameDeltaSec;
    if (this.powderSec >= event.target) this.winEvent(event);
  }

  /** Standing (or nearly) within `radius` of a place one can interact with. */
  private stoppedAt(sim: Simulation, spot: Vec3 | undefined, radius: number): boolean {
    const { player, transport } = sim.state;
    if (!spot || transport.status !== 'RIDING' || player.condition !== 'RIDING') return false;
    return (
      Math.hypot(spot.x - player.position.x, spot.z - player.position.z) <= radius &&
      Math.hypot(player.velocity.x, player.velocity.z) < LESSON_OFFER_SPEED_MS
    );
  }

  /** The heliski guide: talking checks the list and may clear the rider. */
  private updateGuide(sim: Simulation): string | null {
    if (!this.stoppedAt(sim, this.content?.guide, GUIDE_OFFER_RADIUS_M)) return null;
    if (!sim.input.interactPressed) return 'Aperte F para falar com o guia de heliski';
    const jackets = this.notebook.checkHeliski();
    if (this.notebook.heliskiCleared && jackets.length > 0) {
      this.session.toast('Heliski liberado!', 'O guia confia na sua linha', 'medal');
      for (const jacket of jackets) {
        this.session.toast('Jaqueta nova', `${jacket.name} · no caderno`, 'medal');
      }
      this.onFeedback?.('medal');
    }
    this.heliGuide.open();
    return null;
  }

  /** The lodge's door: offers to go in, opens the lodge on the interact press. */
  private updateLodge(sim: Simulation): string | null {
    if (!this.stoppedAt(sim, this.content?.lodgeDoor, LODGE_OFFER_RADIUS_M)) return null;
    if (sim.input.interactPressed) {
      this.lodge.open();
      return null;
    }
    return 'Aperte F para entrar no alojamento';
  }

  /**
   * Lessons: offers one beside an instructor, starts it on the interact
   * press and feeds the one being taken (before the landings are drained).
   * Returns the offer line for the HUD prompt, null when there is none.
   */
  private updateLesson(sim: Simulation, frameDeltaSec: number): string | null {
    const state = sim.state;
    const player = state.player;
    let offer: string | null = null;
    if (state.transport.status === 'RIDING' && player.condition === 'RIDING') {
      const speed = Math.hypot(player.velocity.x, player.velocity.z);
      const spot = (this.content?.instructors ?? []).find(
        (s) =>
          Math.hypot(s.position.x - player.position.x, s.position.z - player.position.z) <=
          LESSON_OFFER_RADIUS_M,
      );
      const lesson = spot ? lessonById(spot.lessonId) : null;
      if (lesson && speed < LESSON_OFFER_SPEED_MS && this.lesson?.lesson.id !== lesson.id) {
        offer = this.notebook.lessonDone(lesson.id)
          ? `Aperte F para repetir a aula com ${lesson.instructor}`
          : `Aperte F para ter aula com ${lesson.instructor}`;
        if (sim.input.interactPressed) {
          this.lesson = new LessonRun(lesson);
          this.session.toast(`Aula · ${lesson.name}`, `${lesson.instructor}: vamos lá!`, 'info');
          this.onFeedback?.('info');
          offer = null;
        }
      }
    }
    const run = this.lesson;
    if (run && state.transport.status === 'RIDING') {
      for (const event of run.update(player, sim.input.brake, sim.trickLandings, frameDeltaSec)) {
        if (event.kind === 'step-passed') {
          this.session.toast('Boa!', event.title, 'trick');
        } else if (event.kind === 'completed') {
          const first = this.notebook.completeLesson(run.lesson.id);
          this.clock.note('lessons');
          this.session.toast(
            first ? 'Aula concluída' : 'Aula repetida',
            `${run.lesson.name} · no caderno`,
            'medal',
          );
          this.onFeedback?.('medal');
          this.lesson = null;
        }
      }
    }
    this.lessonHud.update(this.lesson?.view ?? null);
    return offer;
  }

  /** Name of the lesson being taken (pause menu), null when none. */
  get lessonName(): string | null {
    return this.lesson?.lesson.name ?? null;
  }

  /** Drops the lesson being taken; talking to the instructor starts it over. */
  endLesson(): void {
    this.lesson = null;
    this.lessonHud.update(null);
  }

  /** Finished run → medal/record/session score (result for the overlay). */
  onRunFinished(run: Parameters<GameSession['onRunFinished']>[0]): RunResult {
    const racedPiste = this.session.pisteByStart(run.startRegionId);
    const previousBestSec = racedPiste ? this.notebook.records.best(racedPiste.id) : null;
    const result = this.session.onRunFinished(run);
    this.clock.note('runs');
    const event = this.openEvent();
    if (
      event &&
      result.piste &&
      runWinsEvent(event, {
        pisteId: result.piste.id,
        timeSec: run.stats.timeSec,
        falls: run.stats.falls,
        skidSec: run.stats.skidSec,
        trickScore: result.trickScore,
        previousBestSec,
        medal: result.medal !== null,
      })
    ) {
      this.winEvent(event);
    }
    if (result.piste) {
      const outcome = this.notebook.onRun({
        pisteId: result.piste.id,
        timeSec: run.stats.timeSec,
        falls: run.stats.falls,
        skidSec: run.stats.skidSec,
        trickScore: result.trickScore,
      });
      result.notebook = outcome;
      this.clock.note('stamps', outcome.earned.length);
    }
    // A new record repaints its start board.
    if (result.newRecord) this.renderer.setPisteRecords((id) => this.notebook.records.best(id));
    return result;
  }

  /**
   * Where "back to the start" puts the rider: the piste being raced, else
   * the last one finished. Null before any run and while riding a lift.
   */
  retryTarget(state: Simulation['state']): { name: string; spawn: SpawnPointDefinition } | null {
    // A lift owns the body: the warp would be refused.
    if (state.transport.status !== 'RIDING') return null;
    const running = state.run.status === 'RUNNING' ? state.run.startRegionId : null;
    const piste =
      (running ? this.session.pisteByStart(running) : null) ??
      this.session.results[this.session.results.length - 1]?.piste ??
      null;
    if (!piste) return null;
    const spawn = this.definition.spawnPoints.find((s) => s.id === retrySpawnId(piste.id));
    return spawn ? { name: piste.name, spawn } : null;
  }

  /** The notebook as the pause menu draws it. */
  notebookView(): NotebookView {
    const next = this.notebook.nextTitle;
    return {
      title: this.notebook.title,
      nextTitle: next ? `${next.name} em ${next.missing}` : null,
      stampCount: this.notebook.stampCount,
      stampTotal: this.notebook.stampTotal,
      pistes: (this.content?.pistes ?? []).map((piste) => ({
        name: piste.name,
        badge: this.definition.pistes.find((p) => p.id === piste.id)?.difficulty ?? 'blue',
        stamps: this.notebook.pisteStamps(piste.id),
      })),
      today: this.todayView(),
      lessons: (this.content?.instructors ?? []).flatMap((spot) => {
        const lesson = LESSONS.find((l) => l.id === spot.lessonId);
        return lesson
          ? [
              {
                name: lesson.name,
                detail: `${lesson.instructor} · ${lesson.where}`,
                done: this.notebook.lessonDone(lesson.id),
              },
            ]
          : [];
      }),
      jackets: JACKETS.map((jacket) => ({
        id: jacket.id,
        name: jacket.name,
        how: jacket.how,
        css: `#${(jacket.color ?? PLAYER_JACKET_COLOR).toString(16).padStart(6, '0')}`,
        unlocked: this.notebook.jacketUnlocked(jacket.id),
        equipped: this.notebook.jacket.id === jacket.id,
      })),
    };
  }

  /** Wears an unlocked jacket right away (the notebook saves the choice). */
  equipJacket(id: string): void {
    if (this.notebook.equip(id)) this.renderer.setJacket(this.notebook.jacket.color);
  }

  private pisteName(pisteId: string): string {
    return this.content?.pistes.find((piste) => piste.id === pisteId)?.name ?? pisteId;
  }

  /** A modal of the game layer is open (trail map or lodge). */
  get overlayOpen(): boolean {
    return (this.trailMap?.isOpen ?? false) || this.lodge.visible || this.heliGuide.visible;
  }
  toggleMap(): void {
    this.trailMap?.toggle();
  }
  closeOverlays(): void {
    if (this.trailMap?.isOpen) this.trailMap.toggle();
    this.lodge.close();
    this.heliGuide.close();
  }

  /** Today's weather (fixed by the profile's seed and the day). */
  get weather(): Weather {
    return weatherFor(this.notebook.seed, this.clock.day);
  }

  /** Today's event, drawn once per day. */
  private todaysEvent(): DayEvent | null {
    if (this.eventOfDay !== this.clock.day) {
      this.eventOfDay = this.clock.day;
      this.powderSec = 0;
      this.event = eventFor(
        this.notebook.seed,
        this.clock.day,
        this.weather,
        this.content?.pistes ?? [],
      );
    }
    return this.event;
  }

  /** The event while it can still be won today (open, not won yet). */
  private openEvent(): DayEvent | null {
    const event = this.todaysEvent();
    return event && !this.notebook.eventWonOn(this.clock.day) && eventOpen(event, this.clock.chairs)
      ? event
      : null;
  }

  /** Morning news: the day, its weather and its event. */
  announceDay(): void {
    // Toasts stack newest on top: the event goes first so the day leads.
    const event = this.todaysEvent();
    if (event) {
      this.session.toast(
        'Evento do dia',
        `${event.title} · ${eventWindowLabel(event, this.clock.chairs)}`,
        'info',
      );
    }
    const info = WEATHER_INFO[this.weather];
    this.session.toast(`Dia ${this.clock.day} · ${info.label}`, info.headline, 'info');
  }

  private winEvent(event: DayEvent): void {
    const jackets = this.notebook.winEvent(this.clock.day);
    this.session.toast('Evento vencido!', event.title, 'medal');
    for (const jacket of jackets) {
      this.session.toast('Jaqueta nova', `${jacket.name} · no caderno`, 'medal');
    }
    this.onFeedback?.('medal');
  }

  /** Today as the lodge and the notebook page tell it. */
  private todayView(): TodayView {
    const event = this.todaysEvent();
    const won = this.notebook.eventWonOn(this.clock.day);
    return {
      clock: this.clock.label,
      weather: `${WEATHER_INFO[this.weather].label} · ${WEATHER_INFO[this.weather].headline}`,
      event: event
        ? {
            title: event.title,
            goal: event.goal,
            status: won ? 'vencido' : eventWindowLabel(event, this.clock.chairs),
            progress:
              event.kind === 'powder' && !won
                ? `${Math.min(event.target, Math.floor(this.powderSec))}/${event.target} s`
                : '',
          }
        : null,
      eventsWon: this.notebook.eventsWon,
    };
  }

  /** Day fraction (0 morning … 1 golden hour) now, and after one more chair. */
  get dayFraction(): number {
    return this.clock.fraction;
  }
  get dayFractionAfterChair(): number {
    return this.clock.fractionAfterChair;
  }

  /** A chair ride ended: the day moves on. */
  onLiftRide(): void {
    this.spendChair('Subida');
  }

  /**
   * The rider went back to a start. Restarting a timed run costs a chair of
   * the day; during a lesson it is practice and costs nothing.
   */
  onRetry(): void {
    if (!this.lesson) this.spendChair('Volta à largada');
  }

  private spendChair(what: string): void {
    const use = this.clock.useChair();
    if (use === 'counted') {
      this.session.toast(
        `Cadeira ${this.clock.chairs} de ${CHAIRS_PER_DAY}`,
        `${what} · dia ${this.clock.day}, ${this.clock.phase}`,
        'info',
      );
    } else if (use === 'last-call') {
      this.session.toast('Última cadeira à vista', 'Falta uma subida para o fim do dia', 'info');
    } else if (use === 'day-over') {
      this.session.toast('Fim do dia', 'Desça até a vila e durma no alojamento', 'info');
    }
  }

  private lodgeView(): LodgeView {
    const today = this.clock.summary;
    const tomorrow = WEATHER_INFO[weatherFor(this.notebook.seed, this.clock.day + 1)];
    return {
      today: this.todayView(),
      forecast: `${tomorrow.label} · ${tomorrow.headline}`,
      dayOver: this.clock.over,
      runs: today.runs,
      stamps: today.stamps,
      lessons: today.lessons,
      title: this.notebook.title,
      suggestions: this.notebook
        .suggestions()
        .map((stamp) => ({ piste: this.pisteName(stamp.pisteId), stamp })),
    };
  }

  dispose(): void {
    this.hud.dispose();
    this.guide.dispose();
    this.lessonHud.dispose();
    this.lodge.dispose();
    this.heliGuide.dispose();
    this.trailMap?.dispose();
  }

  /** Legend rows for the trail map (records come from the same store). */
  private trailMapLegend(): TrailMapLegend {
    const content = this.content;
    return {
      pistes: (content?.pistes ?? []).map((info) => {
        const piste = this.definition.pistes.find((p) => p.id === info.id);
        const best = this.notebook.records.best(info.id);
        const stats = content?.pisteStats[info.id];
        const start = this.definition.regions.find(
          (region) => region.id === info.startRegionId,
        )?.position;
        const accessLift = start
          ? [...this.definition.lifts].sort((a, b) => {
              const distance = (lift: typeof a): number => {
                const top = lift.path.reduce(
                  (highest, point) => (point.y > highest.y ? point : highest),
                  lift.path[0]!,
                );
                return Math.hypot(top.x - start.x, top.z - start.z);
              };
              return distance(a) - distance(b);
            })[0]
          : null;
        return {
          name: info.name,
          start: start ? { x: start.x, z: start.z } : undefined,
          access: accessLift
            ? `Lift mais próximo da largada: ${accessLift.name}`
            : 'Passe pelo portal de largada para iniciar.',
          targets: `Ouro ${formatRunTime(info.medals[0])} · Prata ${formatRunTime(info.medals[1])} · Bronze ${formatRunTime(info.medals[2])}`,
          badge: piste?.difficulty ?? 'blue',
          lengthKm: (stats?.lengthM ?? 0) / 1000,
          avgDeg: stats?.avgDeg ?? 0,
          best: best === null ? null : formatRunTime(best),
          medal: best === null ? null : medalFor(best, info.medals),
          stamps: this.notebook.pisteStamps(info.id),
        };
      }),
      lifts: this.liftLegend,
      score: this.session.score,
      flakes: `❄ ${this.session.collected.size}/${this.session.tokenTotal}`,
      notebook: `${this.notebook.title} · ${this.notebook.stampCount}/${this.notebook.stampTotal} carimbos · ${this.clock.label}`,
    };
  }
}
