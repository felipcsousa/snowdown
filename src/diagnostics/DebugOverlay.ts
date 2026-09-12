/**
 * Debug overlay (F3): rich diagnostics panel for physics tuning sessions.
 * GameApp assembles the rows; this class only renders and toggles.
 */
export type DebugRowTone = 'good' | 'warn' | 'bad' | 'info';

export interface DebugRow {
  label: string;
  value: string;
  /** Optional semantic color (EDGE STATE classification etc.). */
  tone?: DebugRowTone;
}

const TONE_CLASS: Record<DebugRowTone, string> = {
  good: 'tone-good',
  warn: 'tone-warn',
  bad: 'tone-bad',
  info: 'tone-info',
};

export class DebugOverlay {
  readonly element: HTMLDivElement;
  private visible = false;
  private rows: HTMLDivElement[] = [];

  constructor(parent: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'debug-overlay';
    this.element.style.display = 'none';
    parent.appendChild(this.element);

    window.addEventListener('keydown', this.onKeyDown);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  toggle(): void {
    this.visible = !this.visible;
    this.element.style.display = this.visible ? 'block' : 'none';
  }

  update(rows: DebugRow[]): void {
    if (!this.visible) return;

    while (this.rows.length < rows.length) {
      const rowEl = document.createElement('div');
      rowEl.className = 'debug-row';
      const labelEl = document.createElement('span');
      labelEl.className = 'debug-label';
      const valueEl = document.createElement('span');
      valueEl.className = 'debug-value';
      rowEl.append(labelEl, valueEl);
      this.element.appendChild(rowEl);
      this.rows.push(rowEl);
    }
    while (this.rows.length > rows.length) {
      this.rows.pop()!.remove();
    }

    rows.forEach((row, i) => {
      const rowEl = this.rows[i]!;
      (rowEl.children[0] as HTMLElement).textContent = row.label;
      const valueEl = rowEl.children[1] as HTMLElement;
      valueEl.textContent = row.value;
      const className = 'debug-value' + (row.tone ? ` ${TONE_CLASS[row.tone]}` : '');
      if (valueEl.className !== className) valueEl.className = className;
    });
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.element.remove();
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'F3') {
      e.preventDefault();
      this.toggle();
    }
  };
}
