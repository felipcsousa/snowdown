/**
 * Dumb DOM overlay: renders lines of diagnostic text, toggled with F3.
 * GameApp assembles the content; this only knows how to show it.
 */
export class DebugOverlay {
  readonly element: HTMLDivElement;
  private readonly lines: HTMLDivElement[] = [];
  private visible = false;

  constructor(parent: HTMLElement, lineCount = 8) {
    this.element = document.createElement('div');
    this.element.className = 'debug-overlay';
    this.element.style.display = 'none';
    for (let i = 0; i < lineCount; i++) {
      const line = document.createElement('div');
      this.element.appendChild(line);
      this.lines.push(line);
    }
    parent.appendChild(this.element);

    window.addEventListener('keydown', this.onKeyDown);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  update(lines: string[]): void {
    if (!this.visible) return;
    for (let i = 0; i < this.lines.length; i++) {
      const el = this.lines[i]!;
      el.textContent = lines[i] ?? '';
    }
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.element.remove();
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'F3') {
      e.preventDefault();
      this.visible = !this.visible;
      this.element.style.display = this.visible ? 'block' : 'none';
    }
  };
}
