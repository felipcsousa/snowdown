/** Shared time/distance formatting (pure — safe for sim and UI layers).
 *  `formatRunTime` is the authoritative clock format; `formatSec` the
 *  compact variant for toasts and the live run card. */

/** mm:ss.mmm — records, result overlay, legend. */
export function formatRunTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const minutes = Math.floor(totalMs / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/** m:ss.d — compact readouts (toasts, live HUD timer). */
export function formatSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

export function formatKm(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters.toFixed(0)} m`;
}

/** Thousands with a dot — score points inside PT-BR prose ("1.000 pts"). */
export function formatPts(points: number): string {
  return Math.round(points).toLocaleString('pt-BR');
}
