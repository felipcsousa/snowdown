import type { TouchButton, TouchInput } from '../input/TouchInput';

export { isTouchDevice as isTouchPrimary } from '../render/quality';

/** Stick travel (px) for full deflection. */
const STICK_RANGE_PX = 56;
/** Steering dead zone as a fraction of the range (thumb jitter). */
const STICK_DEAD = 0.08;

/** Stick deflection for a drag (px) from the touch origin: dead zone, then
 *  linear to full at STICK_RANGE_PX. Pure. */
export function stickAxis(deltaPx: number): number {
  const raw = Math.max(-1, Math.min(1, deltaPx / STICK_RANGE_PX));
  const mag = Math.abs(raw);
  if (mag < STICK_DEAD) return 0;
  return (Math.sign(raw) * (mag - STICK_DEAD)) / (1 - STICK_DEAD);
}

/**
 * On-screen controls for touch devices, kept to what a thumb each can do:
 * the left half of the screen is a floating stick (sideways steers, forward
 * leans and skates when slow, back brakes), the right carries Jump and
 * Grab. Anything contextual — boarding a lift, skipping the ride — is ONE
 * button that only exists while the HUD offers it. Pure presentation over
 * TouchInput; no gameplay rule lives here.
 */
export class TouchControls {
  private readonly root = document.createElement('div');
  private readonly knob = document.createElement('div');
  private readonly base = document.createElement('div');
  private readonly context = document.createElement('button');
  private readonly prompt: HTMLElement | null;
  private contextAction: TouchButton | null = null;
  private contextText = '';
  private stickPointer: number | null = null;
  private originX = 0;
  private originY = 0;

  constructor(
    parent: HTMLElement,
    private readonly input: TouchInput,
    actions: { pause(): void; map(): void },
  ) {
    this.root.className = 'touch-controls';
    document.body.classList.add('touch-ui');
    this.prompt = parent.querySelector<HTMLElement>('.ghud-prompt');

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
      this.stickPointer = null;
      this.input.setStick(0, 0);
      this.base.classList.remove('is-active');
      this.knob.style.transform = '';
    };
    zone.addEventListener('pointerup', endStick);
    zone.addEventListener('pointercancel', endStick);
    this.root.append(zone);

    this.root.append(
      this.holdButton('touch-btn touch-btn-jump', 'Saltar', () => 'jump'),
      this.holdButton('touch-btn touch-btn-tuck', 'Grab', () => 'tuck'),
    );

    this.context = this.holdButton('touch-context', '', () => this.contextAction);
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

  /** Per frame: the rider's speed (auto-skate) and the HUD's current offer. */
  update(speedMs: number): void {
    this.input.setSpeed(speedMs);
    const action = (this.prompt?.dataset.touchAction as TouchButton | undefined) ?? null;
    const text = action ? (this.prompt?.textContent ?? '') : '';
    if (action === this.contextAction && text === this.contextText) return;
    this.contextAction = action;
    this.contextText = text;
    this.context.textContent = text;
    this.context.hidden = !action;
  }

  /** A button that holds `action()` down while a finger is on it. */
  private holdButton(
    className: string,
    label: string,
    action: () => TouchButton | null,
  ): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    let held: TouchButton | null = null;
    button.addEventListener('pointerdown', (e) => {
      held = action();
      if (!held) return;
      button.setPointerCapture(e.pointerId);
      button.classList.add('is-held');
      this.input.press(held);
      e.preventDefault();
    });
    const up = (): void => {
      button.classList.remove('is-held');
      if (held) this.input.release(held);
      held = null;
    };
    button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up);
    button.addEventListener('contextmenu', (e) => e.preventDefault());
    return button;
  }

  private moveStick(e: PointerEvent): void {
    const dx = e.clientX - this.originX;
    const dy = e.clientY - this.originY;
    this.input.setStick(stickAxis(dx), stickAxis(dy));
    const len = Math.hypot(dx, dy);
    const k = len > STICK_RANGE_PX ? STICK_RANGE_PX / len : 1;
    this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
  }

  dispose(): void {
    this.input.reset();
    document.body.classList.remove('touch-ui');
    this.root.remove();
  }
}
