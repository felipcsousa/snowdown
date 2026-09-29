import type { LightingProfile } from './LightingSetup';
import type { CameraFraming } from './cameras/cameraTuning';

export interface PresentationProfile {
  lighting: LightingProfile;
  camera: CameraFraming;
}

/** PinePeak resort lighting and chase camera framing. */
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
