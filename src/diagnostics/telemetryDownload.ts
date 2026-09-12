import type { TelemetryRecorder } from '../simulation/telemetry/TelemetryRecorder';

/** Downloads a TelemetryRecorder snapshot as a JSON file (browser only). */
export function downloadTelemetryJson(
  recorder: TelemetryRecorder,
  filename = `snowdown-telemetry-${recorder.scenario}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
): void {
  const blob = new Blob([recorder.toJSON(true)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
