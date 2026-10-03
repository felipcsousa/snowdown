import type { LessonView } from '../simulation/game/Lesson';

/**
 * The lesson card: which step, what to do, how close the rider is and the
 * instructor's last remark. Built once; update() only writes what changed.
 */
export class LessonHud {
  private readonly root: HTMLDivElement;
  private readonly head: HTMLDivElement;
  private readonly instruction: HTMLDivElement;
  private readonly fill: HTMLDivElement;
  private readonly feedback: HTMLDivElement;
  private shown = '';

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'lesson-hud';
    this.root.setAttribute('role', 'status');
    this.root.hidden = true;
    this.head = document.createElement('div');
    this.head.className = 'lesson-head';
    this.instruction = document.createElement('div');
    this.instruction.className = 'lesson-instruction';
    const bar = document.createElement('div');
    bar.className = 'lesson-bar';
    this.fill = document.createElement('div');
    this.fill.className = 'lesson-fill';
    bar.append(this.fill);
    this.feedback = document.createElement('div');
    this.feedback.className = 'lesson-feedback';
    this.root.append(this.head, this.instruction, bar, this.feedback);
    parent.appendChild(this.root);
  }

  update(view: LessonView | null): void {
    this.root.hidden = view === null;
    if (!view) {
      this.shown = '';
      return;
    }
    this.fill.style.width = `${Math.round(view.progress * 100)}%`;
    const key = `${view.stepIndex}|${view.feedback}`;
    if (key === this.shown) return;
    this.shown = key;
    this.head.textContent = `Aula com ${view.instructor} · ${view.stepIndex + 1}/${view.stepCount} · ${view.title}`;
    this.instruction.textContent = view.instruction;
    this.feedback.textContent = view.feedback;
    this.feedback.hidden = view.feedback === '';
  }

  dispose(): void {
    this.root.remove();
  }
}
