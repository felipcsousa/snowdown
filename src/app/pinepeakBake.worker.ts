/// <reference lib="webworker" />
import { bakePinePeakSync, toTransferable } from './pinepeakBake';

/** Bakes PinePeak off the main thread (see pinepeakBake.ts). */
self.onmessage = () => {
  self.postMessage(toTransferable(bakePinePeakSync()));
};
