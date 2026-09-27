import * as THREE from 'three';
import type { Group as ThreeGroup } from 'three';

/**
 * El Colorado village enrichment (r24): Tripo building models instanced as a
 * hamlet hugging the upper piste edge. Visual-only (ADR-019) — seated on the
 * live terrain via groundYAt so the groom keeps them planted.
 */

interface VillageSpot {
  x: number;
  z: number;
  scale: number;
  yaw: number;
  template: number;
}

/** Hamlet line hugging piste-04's edges: two tiers along the descent. */
function villageSpots(): VillageSpot[] {
  const spots: VillageSpot[] = [];
  // Tier 1: lane-side row descending from the top; Tier 2: set further back.
  const tiers: ReadonlyArray<readonly [number, number]> = [
    [-252, 500],
    [-236, 548],
    [-220, 596],
    [-204, 644],
    [-240, 692],
    [-222, 740],
    [-204, 788],
    [-238, 836],
  ];
  for (const [bx, bz] of tiers) {
    for (const off of [-8, 8, 24]) {
      spots.push({
        x: bx + off + ((bz * 7) % 9) - 4,
        z: bz + ((bx * 13) % 9) - 4,
        scale: 6.5 + ((bz * 11) % 6),
        yaw: Math.PI / 2 + (((bz * 17) % 10) - 5) * 0.06,
        template: (bz + off) % 3,
      });
    }
  }
  return spots;
}

// Dark warm adobe: the Tripo base is light gray (0.8) and the sky fill + fog
// wash pale colors toward white at distance — a darker multiply keeps the
// hamlet reading as brown buildings instead of vanishing into the snow.
const TINT = new THREE.Color(0.42, 0.3, 0.2);

export function buildElColoradoVillage(
  templates: ThreeGroup[],
  groundYAt: (x: number, z: number) => number,
): ThreeGroup {
  const group = new THREE.Group();
  group.name = 'elcolorado-village';
  const spots = villageSpots();

  for (const spot of spots) {
    const tmpl = templates[spot.template] ?? templates[0];
    if (!tmpl) continue;
    const house = tmpl.clone();
    house.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      child.castShadow = true;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (material instanceof THREE.MeshStandardMaterial) {
          material.flatShading = true;
          material.roughness = Math.min(material.roughness, 0.85);
          material.color.multiply(TINT);
          material.needsUpdate = true;
        }
      }
    });
    house.scale.setScalar(spot.scale);
    house.rotation.y = spot.yaw;
    house.position.set(spot.x, groundYAt(spot.x, spot.z) - 0.6, spot.z);
    group.add(house);
  }
  return group;
}
