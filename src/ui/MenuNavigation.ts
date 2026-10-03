/** Shared modal focus/input boundary. Polls only while a menu is visible. */
export class MenuNavigation {
  private frame = 0;
  private previousButtons = new Set<number>();
  private nextAxisAt = 0;
  private arming = true;
  constructor(
    private readonly root: HTMLElement,
    private readonly back: () => void,
    /** Keys that back out while visible (Escape by default; the trail map
     *  declares Escape and KeyM — no more class sniffing here). */
    private readonly closeKeys: readonly string[] = ['Escape'],
  ) {
    window.addEventListener('keydown', this.key, true);
    this.frame = requestAnimationFrame(this.poll);
    this.focusFirst();
  }
  focusFirst(): void {
    this.arming = true;
    this.controls()[0]?.focus();
  }
  private controls(): HTMLElement[] {
    return [
      ...this.root.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, summary'),
    ].filter((el) => el.getClientRects().length > 0);
  }
  private move(delta: number): void {
    const list = this.controls();
    const index = list.indexOf(document.activeElement as HTMLElement);
    list[(index + delta + list.length) % list.length]?.focus();
  }
  private key = (e: KeyboardEvent): void => {
    if (this.root.hidden || !this.root.isConnected) return;
    e.stopImmediatePropagation();
    if (this.closeKeys.includes(e.code)) {
      e.preventDefault();
      this.back();
    } else if (e.code === 'Tab') {
      e.preventDefault();
      this.move(e.shiftKey ? -1 : 1);
    } else if (
      (e.code === 'ArrowDown' || e.code === 'ArrowUp') &&
      !(document.activeElement instanceof HTMLSelectElement)
    ) {
      e.preventDefault();
      this.move(e.code === 'ArrowDown' ? 1 : -1);
    }
  };
  private poll = (now: number): void => {
    this.frame = requestAnimationFrame(this.poll);
    if (this.root.hidden || !this.root.isConnected) {
      this.previousButtons.clear();
      return;
    }
    const pad = [...navigator.getGamepads()].find((p) => p?.connected);
    if (!pad) return;
    const pressed = new Set(pad.buttons.flatMap((b, i) => (b.pressed ? [i] : [])));
    if (this.arming) {
      this.previousButtons = pressed;
      if (!pressed.size && Math.abs(pad.axes[1] ?? 0) < 0.3) this.arming = false;
      return;
    }
    const edge = (i: number): boolean => pressed.has(i) && !this.previousButtons.has(i);
    if (edge(1)) this.back();
    else if (edge(0)) (document.activeElement as HTMLElement)?.click();
    if (now >= this.nextAxisAt) {
      const y = pad.axes[1] ?? 0;
      if (pressed.has(12) || y < -0.6) {
        this.move(-1);
        this.nextAxisAt = now + 220;
      }
      if (pressed.has(13) || y > 0.6) {
        this.move(1);
        this.nextAxisAt = now + 220;
      }
      const x = pad.axes[0] ?? 0;
      const direction = pressed.has(14) || x < -0.6 ? -1 : pressed.has(15) || x > 0.6 ? 1 : 0;
      const active = document.activeElement;
      if (direction && active instanceof HTMLInputElement && active.type === 'range') {
        if (direction > 0) active.stepUp();
        else active.stepDown();
        active.dispatchEvent(new Event('input', { bubbles: true }));
        this.nextAxisAt = now + 100;
      } else if (direction && active instanceof HTMLSelectElement) {
        active.selectedIndex = Math.max(
          0,
          Math.min(active.options.length - 1, active.selectedIndex + direction),
        );
        active.dispatchEvent(new Event('change', { bubbles: true }));
        this.nextAxisAt = now + 220;
      }
    }
    this.previousButtons = pressed;
  };
  dispose(): void {
    cancelAnimationFrame(this.frame);
    window.removeEventListener('keydown', this.key, true);
  }
}
