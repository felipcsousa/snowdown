import { defaultQuality, isTouchDevice } from '../render/quality';

export interface Preferences {
  master: number;
  effects: number;
  ambience: number;
  ui: number;
  hudScale: number;
  minimap: boolean;
  reducedMotion: boolean;
  quality: 'high' | 'low';
}
export const DEFAULT_PREFERENCES: Preferences = {
  master: 0.8,
  effects: 0.85,
  ambience: 0.65,
  ui: 0.55,
  hudScale: 1,
  minimap: true,
  reducedMotion: false,
  quality: 'high',
};
/** HUD default for a device with no saved preference: smaller on a phone in
 *  landscape (thumb reach; the panels are drawn for a monitor). */
function defaultHudScale(): number {
  return isTouchDevice() && window.innerHeight <= 520 ? 0.62 : 1;
}
export function normalizePreferences(raw: unknown): Preferences {
  const p = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const number = (
    key: keyof Preferences,
    min: number,
    max: number,
    fallback: number = DEFAULT_PREFERENCES[key] as number,
  ): number =>
    typeof p[key] === 'number' && Number.isFinite(p[key])
      ? Math.max(min, Math.min(max, p[key] as number))
      : fallback;
  return {
    master: number('master', 0, 1),
    effects: number('effects', 0, 1),
    ambience: number('ambience', 0, 1),
    ui: number('ui', 0, 1),
    hudScale: number('hudScale', 0.6, 1.2, defaultHudScale()),
    minimap: typeof p.minimap === 'boolean' ? p.minimap : true,
    reducedMotion: typeof p.reducedMotion === 'boolean' ? p.reducedMotion : false,
    quality: p.quality === 'low' || p.quality === 'high' ? p.quality : defaultQuality(),
  };
}
export class PreferenceStore {
  value: Preferences;
  constructor() {
    try {
      this.value = normalizePreferences(
        JSON.parse(localStorage.getItem('pinepeak.preferences') ?? 'null'),
      );
    } catch {
      this.value = { ...DEFAULT_PREFERENCES };
    }
    this.apply();
  }
  update(patch: Partial<Preferences>): void {
    this.value = normalizePreferences({ ...this.value, ...patch });
    try {
      localStorage.setItem('pinepeak.preferences', JSON.stringify(this.value));
      localStorage.setItem('snowdown.quality', this.value.quality);
    } catch {
      /* Preferences still work for this session. */
    }
    this.apply();
  }
  private apply(): void {
    document.documentElement.style.setProperty('--hud-scale', String(this.value.hudScale));
    document.body.classList.toggle('reduce-motion', this.value.reducedMotion);
    document.body.classList.toggle('hide-minimap', !this.value.minimap);
  }
}
