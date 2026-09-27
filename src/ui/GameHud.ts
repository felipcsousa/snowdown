import type { Toast } from '../simulation/game/GameSession';

/**
 * Player-facing HUD (the debug readouts live behind F3): run card with the
 * piste badge, timer and medal targets; score / combo / snowflakes; big
 * speedometer; contextual prompt; trick & pickup toasts. Dumb DOM view —
 * everything it shows comes from GameHudModel (src/ui/gameHudModel.ts).
 */

export type BadgeKind = 'green' | 'blue' | 'red' | 'black' | 'orange';

export interface MedalTarget {
  medal: 'gold' | 'silver' | 'bronze';
  text: string;
  /** Still reachable at the current elapsed time. */
  live: boolean;
}

export interface GameHudModel {
  speedKmh: number;
  score: number;
  combo: number;
  tokensGot: number;
  tokensTotal: number;
  /** Timed run in progress (null = free ride). */
  run: { name: string; badge: BadgeKind; time: string; targets: MedalTarget[] } | null;
  /** Free-ride context line (nearest piste / lift / village). */
  location: { name: string; badge: BadgeKind | null; hint: string };
  prompt: string;
  /** Chairlift ride progress (0..1) or null. */
  lift: { name: string; progress: number } | null;
}

const MEDAL_ICON: Record<MedalTarget['medal'], string> = { gold: '🥇', silver: '🥈', bronze: '🥉' };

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
    scoreCard.append(this.score, meta);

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
    this.flakes.textContent = `❄ ${model.tokensGot}/${model.tokensTotal}`;
    this.combo.textContent = model.combo > 1 ? `COMBO x${model.combo}` : '';
    this.combo.style.display = model.combo > 1 ? 'inline-block' : 'none';

    if (model.run) {
      this.runCard.classList.add('is-running');
      this.setBadge(model.run.badge);
      this.runName.textContent = model.run.name;
      this.runTime.textContent = model.run.time;
      const key = model.run.targets.map((t) => `${t.medal}${t.live}`).join();
      if (key !== this.lastKey) {
        this.lastKey = key;
        this.targets.innerHTML = model.run.targets
          .map(
            (t) =>
              `<span class="ghud-target ${t.live ? '' : 'is-missed'}">${MEDAL_ICON[t.medal]} ${t.text}</span>`,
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

    this.prompt.textContent = model.prompt;
    this.prompt.style.display = model.prompt ? 'block' : 'none';

    if (model.lift) {
      this.liftBar.style.display = 'flex';
      this.liftName.textContent = model.lift.name;
      this.liftFill.style.width = `${Math.round(model.lift.progress * 100)}%`;
    } else {
      this.liftBar.style.display = 'none';
    }
  }

  /** Pops new toasts (the session's queue is append-only; ids dedupe). */
  pushToasts(toasts: readonly Toast[]): void {
    for (const toast of toasts) {
      if (this.shownToasts.has(toast.id)) continue;
      this.shownToasts.add(toast.id);
      const node = el('div', `ghud-toast tone-${toast.tone}`);
      const title = el('div', 'ghud-toast-title');
      title.textContent = toast.title;
      const detail = el('div', 'ghud-toast-detail');
      detail.textContent = toast.detail;
      node.append(title, detail);
      this.toastStack.prepend(node);
      while (this.toastStack.children.length > 4) this.toastStack.lastElementChild?.remove();
      window.setTimeout(() => node.classList.add('is-leaving'), 2200);
      window.setTimeout(() => node.remove(), 2700);
    }
  }

  dispose(): void {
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
