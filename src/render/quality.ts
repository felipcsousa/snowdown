/**
 * Render quality preset. `#low` in the URL (or localStorage
 * `snowdown.quality = "low"`) trades shadow resolution, pixel density and
 * distant forest density for frame rate on weaker GPUs. With no stored
 * choice, phones and tablets start on `low`: a mobile GPU should not have to
 * discover the post chain and 4096² shadows by dropping frames first.
 */
export type RenderQuality = 'high' | 'low';

/** Primary pointer is a finger (phones, tablets). */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(pointer: coarse)').matches;
}

/** Quality for a device with no saved preference. */
export function defaultQuality(): RenderQuality {
  return isTouchDevice() ? 'low' : 'high';
}

/**
 * Phone tier: `low` on a touch device. On top of the desktop `low` cuts it
 * pulls the detail bands in (forest LOD, crowd, shadow volume) — a mobile
 * GPU pays for every triangle twice once shadows are on.
 */
export function isMobileTier(): boolean {
  return isTouchDevice() && renderQuality() === 'low';
}

export function renderQuality(): RenderQuality {
  if (typeof window === 'undefined') return 'high';
  if (window.location.hash.includes('low')) return 'low';
  try {
    const stored = window.localStorage.getItem('snowdown.quality');
    return stored === 'low' || stored === 'high' ? stored : defaultQuality();
  } catch {
    return defaultQuality();
  }
}
