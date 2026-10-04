import * as THREE from 'three';

/**
 * The state of the snow on the ground (presentation only), shared by every
 * material that draws it: the terrain holds THESE uniform objects, so the
 * weather reaches the whole mountain by writing four numbers per frame.
 */
export const SNOW_SURFACE = {
  /** 0..1: new snow lying over the groom (covers the corduroy, dusts rock). */
  fresh: { value: 0 },
  /** 0..1: loose snow off the pistes. */
  powder: { value: 0.15 },
  /** 0..1: direct sun reaching the snow (crystals only flash in it). */
  sunny: { value: 1 },
  /** xy: wind heading (unit, world xz); z: 0..1 snow blown along the ground;
   *  w: metres the wind has carried it (the streaks' scroll). */
  wind: { value: new THREE.Vector4(0.93, 0.36, 0, 0) },
};

/** Wind heading over the mountain (world xz, unit): the clouds drift the
 *  same way (DriftClouds), so sky, flakes and ground agree. */
export const WIND_HEADING = new THREE.Vector2(0.93, 0.36).normalize();

/** The scroll wraps here (m): far below where a float starts to grain. */
const SCROLL_WRAP_M = 16384;

export function setSnowSurface(fresh: number, powder: number, sunny: number, drift: number): void {
  SNOW_SURFACE.fresh.value = fresh;
  SNOW_SURFACE.powder.value = powder;
  SNOW_SURFACE.sunny.value = sunny;
  SNOW_SURFACE.wind.value.set(WIND_HEADING.x, WIND_HEADING.y, drift, SNOW_SURFACE.wind.value.w);
}

/** Carries the blown snow along the wind (per frame). */
export function advanceSnowDrift(windMs: number, dtSec: number): void {
  const wind = SNOW_SURFACE.wind.value;
  wind.w = (wind.w + windMs * dtSec) % SCROLL_WRAP_M;
}
