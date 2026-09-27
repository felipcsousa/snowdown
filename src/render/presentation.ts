import type { LightingProfile } from './LightingSetup';
import type { CameraFraming } from './cameras/cameraTuning';

/**
 * Per-mountain presentation: lighting + chase-camera framing as ONE profile
 * a mountain bundle applies on attach (renderer.applyPresentation). The
 * shared tuning files (LightingSetup, cameraTuning) hold the audited DREAM
 * values as the default; a map that needs its own look carries it HERE
 * instead of overriding the globals — one map can no longer silently
 * re-frame or re-light the others (each profile keeps its judge provenance).
 */
export interface PresentationProfile {
  lighting: LightingProfile;
  camera: CameraFraming;
}

/**
 * Dream mountain — the P12.4 look dev (judge-approved against
 * .dream-loop/target.png) and the P12.5-followup framing calibration
 * (rider ~34,5% of frame height, judge B3 SHIP). Also the default.
 */
export const DREAM_PRESENTATION: PresentationProfile = {
  lighting: {
    exposure: 1.25,
    environmentIntensity: 0.42,
    hemisphere: { skyColor: 0xbcd9ff, groundColor: 0x9fc0e8, intensity: 0.9 },
    sun: { intensity: 4.0, shadowIntensity: 1.0, shadowFarM: 1200 },
    sunDistanceM: 160,
  },
  camera: { behindDistM: 3.6, upDistM: 2.0, fovFramingScale: 0.9 },
};

/** PinePeak — brighter ambient for the resort bowl. P14 framing matches the
 *  key-art reference: low and close behind the rider (who reads ~30% of the
 *  frame, lower third), horizon high, lens slightly wide so the speed-driven
 *  FOV kick sells velocity. */
export const PINEPEAK_PRESENTATION: PresentationProfile = {
  lighting: {
    exposure: 1.12,
    environmentIntensity: 0.55,
    hemisphere: { skyColor: 0xc4ddff, groundColor: 0xa9c6ea, intensity: 1.35 },
    sun: { intensity: 4.0, shadowIntensity: 0.82, shadowFarM: 1600 },
    sunDistanceM: 700,
  },
  camera: { behindDistM: 3.4, upDistM: 1.75, fovFramingScale: 1.06 },
};
