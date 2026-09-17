import {
  createGizmoToggles,
  gizmoToggleKeys,
  type DebugGizmoToggles,
} from '../render/debug/DebugGizmos';
import { DEFAULT_FEEDBACK, type FeedbackSettings } from '../render/feedback/feedbackSettings';

/**
 * Keyboard controller for investigation/presentation tooling:
 * - F2 (mountain debug view), F3 (overlay), F4 (gizmos), 1–8 (individual
 *   helpers), F5 (dev overview camera, P9), F9 (telemetry);
 * - F6 wind · F7 shake · F8 speed lines · F10 landing impulse.
 */
export class DebugControls {
  gizmosEnabled = false;
  mountainViewEnabled = false;
  overviewEnabled = false;
  readonly gizmoToggles: DebugGizmoToggles = createGizmoToggles();
  readonly feedback: FeedbackSettings = { ...DEFAULT_FEEDBACK };
  onExportTelemetry: (() => void) | null = null;

  constructor(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window) {
    this.onKeyDown = (e) => {
      // Auto-repeat do SO segurando F2–F10 alternaria o toggle ~30×/s —
      // repeat nunca é um toggle intencional (P12.1 review C3).
      if (e.repeat) return;
      if (e.code === 'F2') {
        e.preventDefault();
        this.mountainViewEnabled = !this.mountainViewEnabled;
        return;
      }
      if (e.code === 'F5') {
        e.preventDefault();
        this.overviewEnabled = !this.overviewEnabled;
        return;
      }
      if (e.code === 'F4') {
        e.preventDefault();
        this.gizmosEnabled = !this.gizmosEnabled;
        return;
      }
      if (e.code === 'F9') {
        e.preventDefault();
        this.onExportTelemetry?.();
        return;
      }
      if (e.code === 'F6') {
        e.preventDefault();
        this.feedback.wind = !this.feedback.wind;
        return;
      }
      if (e.code === 'F7') {
        e.preventDefault();
        this.feedback.shake = !this.feedback.shake;
        return;
      }
      if (e.code === 'F8') {
        e.preventDefault();
        this.feedback.speedLines = !this.feedback.speedLines;
        return;
      }
      if (e.code === 'F10') {
        e.preventDefault();
        this.feedback.landingImpulse = !this.feedback.landingImpulse;
        return;
      }
      const digit = /^Digit([1-8])$/.exec(e.code);
      if (digit) {
        const index = Number(digit[1]) - 1;
        const key = gizmoToggleKeys()[index];
        if (key) this.gizmoToggles[key] = !this.gizmoToggles[key];
      }
    };
    target.addEventListener('keydown', this.onKeyDown);
    this.target = target;
  }

  private target: Pick<Window, 'removeEventListener'>;
  private readonly onKeyDown: (e: KeyboardEvent) => void;

  /** Short status strings for the debug overlay. */
  describe(): string {
    if (!this.gizmosEnabled) return 'off (F4 liga)';
    const active = gizmoToggleKeys().filter((k) => this.gizmoToggles[k]).length;
    return `${active}/8 ativos (1-8)`;
  }

  describeFeedback(): string {
    const f = this.feedback;
    const on = (v: boolean) => (v ? 'on' : 'off');
    return `vento ${on(f.wind)} · shake ${on(f.shake)} · linhas ${on(f.speedLines)} · dip ${on(f.landingImpulse)}`;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
  }
}
