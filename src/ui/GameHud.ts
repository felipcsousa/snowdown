import { icon } from './icons';
import type { Toast } from '../simulation/game/GameSession';

/**
 * Player-facing HUD (the debug readouts live behind F3): run card with the
 * piste badge, timer and medal targets; score / combo / snowflakes; big
 * speedometer; contextual prompt; trick & pickup toasts. Dumb DOM view —
 * everything it shows comes from GameHudModel (src/ui/gameHudModel.ts).
 */

export type BadgeKind = 'green' | 'blue' | 'red' | 'black' | 'orange';

/** What the context button should do while `prompt` is showing (the touch
 *  controls read it as `data-touch-action` on the prompt element). */
export type HudTouchAction = 'interact' | 'liftSkip';

export interface MedalTarget {
  medal: 'gold' | 'silver' | 'bronze';
  text: string;
  /** Still reachable at the current elapsed time. */
  live: boolean;
}

export interface GameHudModel {
  speedKmh: number;
  condition?: string;
  onFoot?: boolean;
  score: number;
  combo: number;
  tokensGot: number;
  tokensTotal: number;
  /** Timed run in progress (null = free ride). */
  run: { name: string; badge: BadgeKind; time: string; targets: MedalTarget[] } | null;
  /** Free-ride context line (nearest piste / lift / village). */
  location: { name: string; badge: BadgeKind | null; hint: string };
  /** Contextual line (keyboard wording; GameHud adapts it per device). */
  prompt: string;
  /** Action the touch context button performs for `prompt`, if any. */
  promptAction: HudTouchAction | null;
  /** Chairlift ride progress (0..1) or null. */
  lift: { name: string; progress: number; exits: string } | null;
}

const MEDAL_ICON: Record<MedalTarget['medal'], string> = {
  gold: icon('medal'),
  silver: icon('medal'),
  bronze: icon('medal'),
};

export class GameHud {
  private readonly root: HTMLDivElement;
  private readonly runCard: HTMLDivElement;
  private readonly badge: HTMLSpanElement;
  private readonly runName: HTMLSpanElement;
  private readonly runTime: HTMLDivElement;
  private readonly targets: HTMLDivElement;
  private readonly hint: HTMLDivElement;
  private readonly score: HTMLDivElement;
  private readonly combo: HTMLSpanElement;
  private readonly flakes: HTMLSpanElement;
  private readonly speed: HTMLSpanElement;
  private readonly prompt: HTMLDivElement;
  private readonly toastStack: HTMLDivElement;
  private readonly liftBar: HTMLDivElement;
  private readonly liftFill: HTMLDivElement;
  private readonly liftName: HTMLSpanElement;
  private readonly shownToasts = new Set<number>();
  private lastKey = '';
  private lastCombo = 1;
  private flakesValue = '';
  private timers = new Set<number>();

  constructor(parent: HTMLElement) {
    this.root = el('div', 'ghud');
    this.runCard = el('div', 'ghud-card ghud-run');
    const head = el('div', 'ghud-run-head');
    this.badge = el('span', 'ghud-badge');
    this.runName = el('span', 'ghud-run-name');
    head.append(this.badge, this.runName);
    this.runTime = el('div', 'ghud-run-time');
    this.targets = el('div', 'ghud-targets');
    this.hint = el('div', 'ghud-hint');
    this.runCard.append(head, this.runTime, this.targets, this.hint);

    const scoreCard = el('div', 'ghud-card ghud-score');
    this.score = el('div', 'ghud-score-value');
    const meta = el('div', 'ghud-score-meta');
    this.combo = el('span', 'ghud-combo');
    this.flakes = el('span', 'ghud-flakes');
    meta.append(this.flakes, this.combo);
    const scoreLabel = el('span', 'ghud-label');
    scoreLabel.textContent = 'PONTOS';
    scoreCard.append(scoreLabel, this.score, meta);

    const speedCard = el('div', 'ghud-speed');
    this.speed = el('span', 'ghud-speed-value');
    const unit = el('span', 'ghud-speed-unit');
    unit.textContent = 'km/h';
    speedCard.append(this.speed, unit);

    this.prompt = el('div', 'ghud-prompt');
    this.toastStack = el('div', 'ghud-toasts');

    this.liftBar = el('div', 'ghud-lift');
    this.liftName = el('span', 'ghud-lift-name');
    const track = el('div', 'ghud-lift-track');
    this.liftFill = el('div', 'ghud-lift-fill');
    track.append(this.liftFill);
    this.liftBar.append(this.liftName, track);

    this.root.append(
      this.runCard,
      scoreCard,
      speedCard,
      this.prompt,
      this.toastStack,
      this.liftBar,
    );
    parent.appendChild(this.root);
  }

  update(model: GameHudModel): void {
    this.speed.textContent = `${Math.round(model.speedKmh)}`;
    this.score.textContent = model.score.toLocaleString('en-US');
    const flakes = `${model.tokensGot}/${model.tokensTotal}`;
    if (flakes !== this.flakesValue) {
      this.flakesValue = flakes;
      this.flakes.innerHTML = `${icon('flake')} ${flakes}`;
    }
    this.root.dataset.state =
      model.condition && model.condition !== 'RIDING'
        ? 'fallen'
        : model.onFoot
          ? 'walking'
          : model.lift
            ? 'lift'
            : model.run
              ? 'race'
              : 'explore';
    this.root.classList.toggle('has-combo', model.combo > 1);
    if (model.combo > this.lastCombo) {
      this.combo.classList.remove('combo-bump');
      void this.combo.offsetWidth;
      this.combo.classList.add('combo-bump');
    }
    this.lastCombo = model.combo;
    this.combo.textContent = model.combo > 1 ? `COMBO x${model.combo}` : '';
    this.combo.style.display = model.combo > 1 ? 'inline-block' : 'none';

    if (model.run) {
      this.runCard.classList.add('is-running');
      this.setBadge(model.run.badge);
      this.runName.textContent = model.run.name;
      this.runTime.textContent = model.run.time;
      const target = model.run.targets.find((t) => t.live);
      const key = target ? `${target.medal}${target.text}` : 'missed';
      if (key !== this.lastKey) {
        this.lastKey = key;
        this.targets.innerHTML = (target ? [target] : [])
          .map(
            (t) =>
              `<span class="ghud-target ${t.live ? '' : 'is-missed'}">${MEDAL_ICON[t.medal]} ${t.medal === 'gold' ? 'Ouro' : t.medal === 'silver' ? 'Prata' : 'Bronze'} · ${t.text}</span>`,
          )
          .join('');
      }
      this.hint.textContent = '';
    } else {
      this.runCard.classList.remove('is-running');
      this.setBadge(model.location.badge);
      this.runName.textContent = model.location.name;
      this.runTime.textContent = '';
      if (this.lastKey !== '') {
        this.lastKey = '';
        this.targets.innerHTML = '';
      }
      this.hint.textContent = model.location.hint;
    }

    const device = document.body.dataset.inputDevice;
    // Touch: an offer the player can act on becomes the one context button
    // (TouchControls reads data-touch-action on the prompt element); the
    // wording follows the structured action, never string-matching.
    let prompt = model.prompt;
    if (device === 'gamepad') {
      prompt = prompt.replace('Aperte F', 'Aperte Y').replace('Shift', 'B');
    } else if (device === 'touch') {
      if (model.promptAction === 'interact') {
        prompt = prompt
          .replace('Aperte F para pegar o ', 'Pegar o ')
          .replace('Aperte F para ter aula', 'Ter aula')
          .replace('Aperte F para repetir', 'Repetir')
          .replace('Aperte F para entrar', 'Entrar')
          .replace('Aperte F para falar', 'Falar');
      } else if (model.promptAction === 'liftSkip') {
        prompt = 'Pular para o topo';
      } else {
        prompt = prompt.replace('Freie (Shift)', 'Puxe para trás');
      }
    }
    this.prompt.textContent = prompt;
    this.prompt.dataset.touchAction = model.promptAction ?? '';
    this.prompt.style.display = model.prompt ? 'block' : 'none';

    if (model.lift) {
      this.liftBar.style.display = 'flex';
      this.liftName.textContent = model.lift.exits
        ? `${model.lift.name} · ${model.lift.exits}`
        : model.lift.name;
      this.liftFill.style.width = `${Math.round(model.lift.progress * 100)}%`;
    } else {
      this.liftBar.style.display = 'none';
    }
  }

  /** The contextual prompt line (the touch controls' context button reads
   *  its data-touch-action dataset). Created once; never rebuilt. */
  get promptElement(): HTMLElement {
    return this.prompt;
  }

  /** Pops new toasts (the session's queue is append-only; ids dedupe). */
  pushToasts(toasts: readonly Toast[]): void {
    const priority = { medal: 5, trick: 4, fail: 3, info: 2, pickup: 1 };
    const fresh = toasts.filter((toast) => !this.shownToasts.has(toast.id));
    for (const toast of fresh) this.shownToasts.add(toast.id);
    // The session queue is drained every frame; bound the dedupe history.
    if (this.shownToasts.size > 256) this.shownToasts.clear();
    const sorted = fresh.sort((a, b) => priority[b.tone] - priority[a.tone]);
    for (const toast of sorted.slice(0, 2)) {
      if (toast.tone === 'pickup' && this.toastStack.querySelector('.tone-medal, .tone-trick'))
        continue;
      const node = el('div', `ghud-toast tone-${toast.tone}`);
      node.dataset.priority = String(priority[toast.tone]);
      const title = el('div', 'ghud-toast-title');
      title.textContent = toast.title.replace(/❄|★|🥇|🥈|🥉/gu, '').trim();
      const detail = el('div', 'ghud-toast-detail');
      detail.textContent = toast.detail;
      node.append(title, detail);
      if (toast.tone === 'pickup') this.toastStack.querySelector('.tone-pickup')?.remove();
      this.toastStack.prepend(node);
      while (this.toastStack.children.length > 2) {
        const children = [...this.toastStack.children] as HTMLElement[];
        children
          .sort((a, b) => Number(a.dataset.priority) - Number(b.dataset.priority))[0]
          ?.remove();
      }
      this.schedule(() => node.classList.add('is-leaving'), 2200);
      this.schedule(() => node.remove(), 2700);
    }
  }
  private schedule(callback: () => void, ms: number): void {
    const timer = window.setTimeout(() => {
      this.timers.delete(timer);
      callback();
    }, ms);
    this.timers.add(timer);
  }

  dispose(): void {
    for (const timer of this.timers) window.clearTimeout(timer);
    this.root.remove();
  }

  private setBadge(kind: BadgeKind | null): void {
    this.badge.className = `ghud-badge${kind ? ` badge-${kind}` : ''}`;
    this.badge.style.display = kind ? 'inline-block' : 'none';
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  return node;
}
