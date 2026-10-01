import { INPUT_TUNING } from '../input/InputTuning';
import type { TouchButton, TouchInput } from '../input/TouchInput';

/** Is `value` an action the HUD's context button performs? (The dataset is
 *  a string channel between GameHud and here; this keeps the read honest.) */
export function isTouchAction(value: string): value is TouchButton {
  return value === 'interact' || value === 'liftSkip';
}

/** Stick deflection for a drag (px) from the touch origin: dead zone, then
 *  linear to full at the stick range. Pure. */
export function stickAxis(deltaPx: number): number {
  const { touchStickRangePx: range, touchStickDeadzone: dead } = INPUT_TUNING;
  const raw = Math.max(-1, Math.min(1, deltaPx / range));
  const mag = Math.abs(raw);
  if (mag < dead) return 0;
  return (Math.sign(raw) * (mag - dead)) / (1 - dead);
}

/** The HUD's current offer, read from the prompt element's dataset. */
function offerOf(prompt: HTMLElement): TouchButton | null {
  const dataset = prompt.dataset.touchAction ?? '';
  return isTouchAction(dataset) ? dataset : null;
}

/**
 * On-screen controls for touch devices, kept to what a thumb each can do:
 * the left half of the screen is a floating stick (sideways steers, forward
 * leans and skates when slow, back brakes), the right carries Jump and
 * Grab. Anything contextual — boarding a lift, skipping the ride — is ONE
 * button that only exists while the HUD offers it (GameHud publishes the
 * offer on the prompt element's data-touch-action). Pure presentation over
 * TouchInput; no gameplay rule lives here.
 */
export class TouchControls {
  private readonly root = document.createElement('div');
  private readonly knob = document.createElement('div');
  private readonly base = document.createElement('div');
  private readonly context: HTMLButtonElement;
  /** Releases the context button's hold (input + visuals). */
  private contextRelease: () => void = () => undefined;
  private readonly prompt: HTMLElement | null;
  /** Releases every held button back to neutral (input + visuals). */
  private readonly releases: (() => void)[] = [];
  private contextAction: TouchButton | null = null;
  private contextText = '';
  private stickPointer: number | null = null;
  private originX = 0;
  private originY = 0;

  constructor(
    parent: HTMLElement,
    /** The HUD's prompt line (stable element): carries the context offer.
     *  Null when no game HUD exists — then there is no context button. */
    prompt: HTMLElement | null,
    private readonly input: TouchInput,
    actions: { pause(): void; map(): void },
  ) {
    this.root.className = 'touch-controls';
    document.body.classList.add('touch-ui');
    this.prompt = prompt;

    const zone = document.createElement('div');
    zone.className = 'touch-stick-zone';
    this.base.className = 'touch-stick-base';
    this.knob.className = 'touch-stick-knob';
    this.base.append(this.knob);
    zone.append(this.base);
    zone.addEventListener('pointerdown', (e) => {
      if (this.stickPointer !== null) return;
      this.stickPointer = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      this.originX = e.clientX;
      this.originY = e.clientY;
      const rect = zone.getBoundingClientRect();
      this.base.style.left = `${e.clientX - rect.left}px`;
      this.base.style.top = `${e.clientY - rect.top}px`;
      this.base.classList.add('is-active');
      this.moveStick(e);
      e.preventDefault();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.stickPointer) this.moveStick(e);
    });
    const endStick = (e: PointerEvent): void => {
      if (e.pointerId !== this.stickPointer) return;
      this.endStick();
    };
    zone.addEventListener('pointerup', endStick);
    zone.addEventListener('pointercancel', endStick);
    // A hidden zone (pause overlay) or a stolen capture must not leave the
    // stick deflected.
    zone.addEventListener('lostpointercapture', endStick);
    this.root.append(zone);

    this.root.append(
      this.holdButton('touch-btn touch-btn-jump', 'Saltar', () => 'jump').button,
      this.holdButton('touch-btn touch-btn-tuck', 'Grab', () => 'tuck').button,
    );

    const context = this.holdButton('touch-context', '', () => this.contextAction);
    this.context = context.button;
    this.contextRelease = context.release;
    this.context.hidden = true;
    this.root.append(this.context);

    const system = document.createElement('div');
    system.className = 'touch-system';
    const systemButton = (label: string, name: string, run: () => void): void => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'touch-sys-btn';
      button.textContent = label;
      button.setAttribute('aria-label', name);
      button.addEventListener('click', run);
      system.append(button);
    };
    systemButton('II', 'Pausar', actions.pause);
    systemButton('Mapa', 'Mapa de pistas', actions.map);
    this.root.append(system);

    parent.append(this.root);
  }

  /** Per frame: sync the context button with the HUD's current offer. */
  update(): void {
    const prompt = this.prompt;
    let action: TouchButton | null = null;
    let text = '';
    if (prompt) {
      action = offerOf(prompt);
      if (action) text = prompt.textContent ?? '';
    }
    if (action === this.contextAction && text === this.contextText) return;
    // The offer under a held finger changed: drop the hold rather than keep
    // the old action pressed for the rest of the run.
    if (this.contextAction !== null && action !== this.contextAction) this.contextRelease();
    this.contextAction = action;
    this.contextText = text;
    this.context.textContent = text;
    this.context.hidden = !action;
  }

  /** Back to neutral (menus, pause, input-block): releases held buttons and
   *  the stick, and clears the visuals the input reset cannot reach. */
  reset(): void {
    for (const release of this.releases) release();
    if (this.stickPointer !== null) this.endStick();
  }

  /** A button that holds `action()` down while a finger (or Enter/Space —
   *  it is a real, focusable button) is on it, and its release. */
  private holdButton(
    className: string,
    label: string,
    action: () => TouchButton | null,
  ): { button: HTMLButtonElement; release: () => void } {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    let held: TouchButton | null = null;
    const down = (): void => {
      held = action();
      if (!held) return;
      button.classList.add('is-held');
      this.input.press(held);
    };
    const up = (): void => {
      button.classList.remove('is-held');
      if (held) this.input.release(held);
      held = null;
    };
    button.addEventListener('pointerdown', (e) => {
      down();
      if (held) button.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    // display:none under a held finger (the context offer vanished) must
    // not leave the action pressed forever.
    button.addEventListener('lostpointercapture', up);
    button.addEventListener('keydown', (e) => {
      if (!e.repeat && (e.key === 'Enter' || e.key === ' ')) {
        down();
        e.preventDefault();
      }
    });
    button.addEventListener('keyup', (e) => {
      if (e.key === 'Enter' || e.key === ' ') up();
    });
    button.addEventListener('contextmenu', (e) => e.preventDefault());
    this.releases.push(up);
    return { button, release: up };
  }

  private endStick(): void {
    this.stickPointer = null;
    this.input.setStick(0, 0);
    this.base.classList.remove('is-active');
    this.knob.style.transform = '';
  }

  private moveStick(e: PointerEvent): void {
    const dx = e.clientX - this.originX;
    const dy = e.clientY - this.originY;
    this.input.setStick(stickAxis(dx), stickAxis(dy));
    const len = Math.hypot(dx, dy);
    const k = len > INPUT_TUNING.touchStickRangePx ? INPUT_TUNING.touchStickRangePx / len : 1;
    this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  }

  dispose(): void {
    this.reset();
    this.input.reset();
    document.body.classList.remove('touch-ui');
    this.root.remove();
  }
}
