import { MenuNavigation } from './MenuNavigation';

/** Construction options shared by every modal overlay. */
export interface ModalOverlayOptions {
  /** Root class(es), e.g. `'presentation-overlay guide-overlay'`. */
  className: string;
  /** Accessible name of the dialog. */
  ariaLabel: string;
  /** Keys that back out while open (Escape by default; the trail map also
   *  answers M). Handed to MenuNavigation. */
  closeKeys?: readonly string[];
  /** Opened / closed — the app's pause owner consumes this. Never fired for
   *  a no-op open/close. */
  onChange?: (open: boolean) => void;
}

/**
 * Shared modal chrome for the overlays that take over the screen. One root
 * (`role="dialog"`, `aria-modal`) whose visibility is the `hidden` attribute
 * — the stylesheet's `[hidden] { display: none !important }` outranks every
 * overlay's `display:` rule — focus captured on open and restored on close,
 * and MenuNavigation wired while visible. Subclasses render into `root` and
 * call open()/close(); what opening MEANS (the app pausing the mountain) is
 * decided by whoever consumes onChange, never by the overlay.
 */
export abstract class ModalOverlay {
  protected readonly root: HTMLDivElement;
  /** Fired once per real open/close transition (no-ops stay silent). */
  protected readonly onChange?: (open: boolean) => void;
  private navigation: MenuNavigation | null = null;
  private returnFocus: HTMLElement | null = null;
  private readonly closeKeys: readonly string[];

  constructor(parent: HTMLElement, options: ModalOverlayOptions) {
    this.root = document.createElement('div');
    this.root.className = options.className;
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', options.ariaLabel);
    this.closeKeys = options.closeKeys ?? ['Escape'];
    this.onChange = options.onChange;
    parent.append(this.root);
  }

  get visible(): boolean {
    return !this.root.hidden;
  }

  /**
   * Shows the modal: subclasses render into `root` first, then call this.
   * `interactive = false` (a passive announcement, like the auto-shown run
   * result that must not steal the keyboard mid-ride) skips focus capture
   * and menu navigation. Re-opening while visible only rebuilds the
   * navigation — the change is reported once per real transition.
   */
  protected open(interactive = true): void {
    const wasVisible = this.visible;
    if (!wasVisible && interactive) {
      this.returnFocus = document.activeElement as HTMLElement;
    }
    this.root.hidden = false;
    this.navigation?.dispose();
    this.navigation = interactive
      ? new MenuNavigation(this.root, () => this.back(), this.closeKeys)
      : null;
    if (!wasVisible) this.onChange?.(true);
  }

  /** Hides the modal (no-op when already hidden): focus returns before the
   *  change is reported. */
  protected close(): void {
    if (!this.visible) return;
    this.root.hidden = true;
    this.navigation?.dispose();
    this.navigation = null;
    this.returnFocus?.focus();
    this.returnFocus = null;
    this.onChange?.(false);
  }

  /** The navigation's back-out (Esc / gamepad B): a plain close. */
  protected back(): void {
    this.close();
  }

  dispose(): void {
    this.navigation?.dispose();
    this.navigation = null;
    this.root.remove();
  }
}
