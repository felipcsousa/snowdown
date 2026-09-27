/**
 * Render quality preset. `#low` in the URL (or localStorage
 * `snowdown.quality = "low"`) trades shadow resolution, pixel density and
 * the distant forest carpet for frame rate on weaker GPUs.
 */
export type RenderQuality = 'high' | 'low';

export function renderQuality(): RenderQuality {
  if (typeof window === 'undefined') return 'high';
  if (window.location.hash.includes('low')) return 'low';
  try {
    return window.localStorage.getItem('snowdown.quality') === 'low' ? 'low' : 'high';
  } catch {
    return 'high';
  }
}
