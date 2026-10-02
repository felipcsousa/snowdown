import { VILLAGE_MODEL_SIZE } from './villageCollisionTemplates';

/**
 * Village building types (tools/blender/build_buildings.py → buildings.glb,
 * objects BLD_<TYPE>). Their footprint and height come from that build:
 * colliders are made from these numbers before the GLB is loaded.
 */

export type BuildingType = 'CHALET' | 'LCHALET' | 'HOTEL' | 'SHOP' | 'AFRAME' | 'STONEHOUSE';

export const BUILDING_TYPES: Record<
  BuildingType,
  { width: number; depth: number; height: number }
> = VILLAGE_MODEL_SIZE;

/** Per-building repaint palette (by Blender material name). */
export const BUILDING_PALETTE: Record<string, readonly number[]> = {
  // The two darkest timbers were crushing whole facades to black wherever the
  // sun did not reach them, so the floor of the range is a dark wood rather
  // than a hole.
  V_WOOD: [0x7b4a2b, 0x8c5a35, 0x745030, 0x94643d, 0x6b4630],
  V_PLASTER: [0xede6da, 0xf2e6c8, 0xe9d7c7, 0xdfe6ea, 0xf0dcc0],
  V_DOOR: [0x4a3020, 0x3a2616, 0x5a3a24],
  V_SHUTTER: [0x2f6b3f, 0x8f2f2a, 0x2c4f7c, 0x3a3f45, 0x6b4a2f],
  V_AWNING: [0xd8382b, 0x2f6fd6, 0x1f9e7a, 0xf06a1f, 0x7b2d8e],
  V_SIGN: [0x2a2e35, 0x3c2a1f, 0x14365e],
};

/**
 * Which type stands where: the inner ring faces the plaza (shops, cafés),
 * the middle rings carry the hotels, the outskirts and the lake hamlet are
 * residential (chalets, stone houses, A-frames). `h` ∈ [0, 1) is the
 * building's own hash.
 */
export function buildingTypeFor(ringIndex: number, h: number): BuildingType {
  if (ringIndex === 0) return h < 0.6 ? 'SHOP' : h < 0.85 ? 'CHALET' : 'LCHALET';
  if (ringIndex === 1)
    return h < 0.35 ? 'HOTEL' : h < 0.6 ? 'LCHALET' : h < 0.8 ? 'SHOP' : 'CHALET';
  if (ringIndex === 2)
    return h < 0.25 ? 'HOTEL' : h < 0.55 ? 'CHALET' : h < 0.8 ? 'LCHALET' : 'STONEHOUSE';
  return h < 0.35 ? 'CHALET' : h < 0.6 ? 'STONEHOUSE' : h < 0.8 ? 'AFRAME' : 'LCHALET';
}
