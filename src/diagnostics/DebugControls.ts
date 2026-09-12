import {
  createGizmoToggles,
  gizmoToggleKeys,
  type DebugGizmoToggles,
} from '../render/debug/DebugGizmos';

/**
 * Keyboard controller for investigation tooling:
 * - F4: enable/disable the debug gizmo layer;
 * - 1..8: toggle individual helpers (order from gizmoToggleKeys());
 * - F9: export telemetry JSON (via onExportTelemetry).
 */
export class DebugControls {
  gizmosEnabled = false;
  readonly gizmoToggles: DebugGizmoToggles = createGizmoToggles();
  onExportTelemetry: (() => void) | null = null;

  constructor(target: Pick<Window, 'addEventListener' | 'removeEventListener'> = window) {
    this.onKeyDown = (e) => {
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

  /** Short status string for the debug overlay. */
  describe(): string {
    if (!this.gizmosEnabled) return 'off (F4 liga)';
    const active = gizmoToggleKeys().filter((k) => this.gizmoToggles[k]).length;
    return `${active}/8 ativos (1-8)`;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
  }
}
