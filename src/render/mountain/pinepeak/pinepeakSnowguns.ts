import * as THREE from 'three';
import { SceneryResidency } from './sceneryResidency';
import type { PinePeakMountain } from '../../../simulation/mountain/pinepeak/pinepeakMountain';
import { pisteFrameAt } from '../../../simulation/mountain/pinepeak/pinepeakTerrain';
import { segmentDistance } from '../../../simulation/mountain/PisteTrackingSystem';
import { VILLAGE, LAKE } from '../../../simulation/mountain/pinepeak/pinepeakLayout';
import type { MeshTemplate } from './pinepeakLibrary';
import { bakeTemplate } from './pinepeakLibrary';
import type { ObstacleColliderBuilder } from './pinepeakColliders';

export const SNOWGUN_KINDS = ['tower', 'tripod', 'mobile'] as const;
export type SnowgunKind = (typeof SNOWGUN_KINDS)[number];
export type SnowgunTemplates = Partial<Record<SnowgunKind, MeshTemplate>>;
export interface SnowgunSpot {
  kind: SnowgunKind;
  x: number;
  z: number;
  yaw: number;
  baseY: number;
  pisteId: string;
}
export const SNOWGUN_BOX = {
  tower: { width: 2.96, height: 5.57, depth: 2.56 },
  tripod: { width: 2.67, height: 2.92, depth: 2.52 },
  mobile: { width: 2.38, height: 2.85, depth: 3.86 },
};

/** Stand on the lowest ground under the base; no floating downhill legs. */
export function snowgunBaseY(
  x: number,
  z: number,
  kind: SnowgunKind,
  groundY: (x: number, z: number) => number,
): number {
  const radius = Math.hypot(SNOWGUN_BOX[kind].width, SNOWGUN_BOX[kind].depth) / 2;
  return (
    Math.min(
      ...[
        [0, 0],
        [radius, 0],
        [-radius, 0],
        [0, radius],
        [0, -radius],
      ].map(([dx, dz]) => groundY(x + dx!, z + dz!)),
    ) - 0.04
  );
}

/** Alternating piste shoulders, aimed across/downhill; never in the riding lane. */
export function placeSnowguns(
  mountain: PinePeakMountain,
  keepOut: readonly { x: number; z: number; radius: number }[],
): SnowgunSpot[] {
  const { terrain, definition } = mountain;
  const spots: SnowgunSpot[] = [];
  terrain.pisteProfiles.forEach((profile, pi) => {
    for (let station = 0; station < 4; station++) {
      const fraction = [0.16, 0.36, 0.6, 0.82][station]!;
      const target = profile.samples.at(-1)!.s * fraction;
      const center = profile.samples.findIndex((p) => p.s >= target);
      const kind: SnowgunKind =
        station === 3
          ? 'mobile'
          : profile.halfWidth >= 15 && station % 2 === 0
            ? 'tower'
            : 'tripod';
      let found = false;
      for (const shift of [0, 6, -6, 12, -12, 20, -20]) {
        if (found) break;
        const i = Math.max(3, Math.min(profile.samples.length - 4, center + shift));
        const f = pisteFrameAt(profile, i);
        for (const side of [(station + pi) % 2 === 0 ? 1 : -1, (station + pi) % 2 === 0 ? -1 : 1]) {
          const off = profile.halfWidth + 8;
          const x = f.p.x + f.nx * side * off,
            z = f.p.z + f.nz * side * off;
          if (Math.hypot(x - VILLAGE.x, z - VILLAGE.z) < VILLAGE.radius + 12) continue;
          if (Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz) < 1.2) continue;
          if (keepOut.some((o) => Math.hypot(x - o.x, z - o.z) < o.radius + 4)) continue;
          if (spots.some((o) => Math.hypot(x - o.x, z - o.z) < 65)) continue;
          if (
            definition.lifts.some((lift) =>
              lift.path.some(
                (p, j) =>
                  j > 0 &&
                  segmentDistance(x, z, lift.path[j - 1]!.x, lift.path[j - 1]!.z, p.x, p.z) < 22,
              ),
            )
          )
            continue;
          if (
            terrain.pisteProfiles.some((other) =>
              other.samples.some(
                (p, j) =>
                  j > 0 &&
                  segmentDistance(
                    x,
                    z,
                    other.samples[j - 1]!.x,
                    other.samples[j - 1]!.z,
                    p.x,
                    p.z,
                  ) <
                    other.halfWidth + 5,
              ),
            )
          )
            continue;
          const height = terrain.heightAt(x, z);
          const slope =
            Math.hypot(
              terrain.heightAt(x + 2, z) - terrain.heightAt(x - 2, z),
              terrain.heightAt(x, z + 2) - terrain.heightAt(x, z - 2),
            ) / 4;
          if (slope > 0.38 || !Number.isFinite(height)) continue;
          spots.push({
            kind,
            x,
            z,
            yaw: Math.atan2(-side * f.nx + f.dirX * 0.6, -side * f.nz + f.dirZ * 0.6),
            baseY: snowgunBaseY(x, z, kind, terrain.heightAt),
            pisteId: profile.id,
          });
          found = true;
          break;
        }
      }
    }
  });
  return spots;
}

export function addSnowgunColliders(
  builder: ObstacleColliderBuilder,
  spots: readonly SnowgunSpot[],
): void {
  for (const p of spots) {
    const box = SNOWGUN_BOX[p.kind];
    if (p.kind === 'tower') {
      builder.addBox(p.x, p.baseY, p.z, box.width, 0.5, box.depth, p.yaw);
      builder.addPrism(p.x, p.baseY, p.z, 0.23, 4.1, 8);
      builder.addBox(p.x, p.baseY + 3.6, p.z, 1.15, 1.97, 2.3, p.yaw);
    } else builder.addBox(p.x, p.baseY, p.z, box.width, box.height, box.depth, p.yaw);
  }
}

/** A cheap silhouette stays available while detailed chunks load or retire. */
export function buildSnowguns(
  spots: readonly SnowgunSpot[],
  templates: SnowgunTemplates,
  load?: (kind: SnowgunKind) => Promise<MeshTemplate | null>,
) {
  const group = new THREE.Group();
  group.name = 'pinepeak-snowguns';
  const drum = new THREE.CylinderGeometry(0.65, 0.65, 1.3, 8);
  drum.rotateX(Math.PI / 2);
  const support = new THREE.CylinderGeometry(0.15, 0.22, 1, 5);
  const yellow = new THREE.MeshLambertMaterial({ color: 0xe8b82a });
  const grey = new THREE.MeshLambertMaterial({ color: 0x51585d });
  const pending = new Map<SnowgunKind, Promise<void>>();
  let disposed = false;
  const proxies: THREE.Group[] = [];
  const detailRoots: Array<THREE.Group | null> = spots.map(() => null);
  const chunks = spots.map((spot, i) => {
    const proxy = new THREE.Group();
    proxy.position.set(spot.x, spot.baseY, spot.z);
    proxy.rotation.y = spot.yaw;
    const height = spot.kind === 'tower' ? 4.6 : 2.1;
    const head = new THREE.Mesh(drum, yellow);
    head.position.y = height;
    const stem = new THREE.Mesh(support, grey);
    stem.scale.y = height;
    stem.position.y = height / 2;
    proxy.add(stem, head);
    group.add(proxy);
    proxies.push(proxy);
    const matrix = new THREE.Matrix4().compose(
      proxy.position,
      proxy.quaternion,
      new THREE.Vector3(1, 1, 1),
    );
    return {
      bounds: new THREE.Sphere(new THREE.Vector3(spot.x, spot.baseY + height / 2, spot.z), 4),
      create() {
        const template = templates[spot.kind];
        if (!template) {
          if (load && !pending.has(spot.kind)) {
            pending.set(
              spot.kind,
              load(spot.kind)
                .then((value) => {
                  if (!disposed && value) templates[spot.kind] = value;
                })
                .catch((error: unknown) => console.warn('Snowgun detail unavailable', error)),
            );
          }
          return null;
        }
        const root = new THREE.Group();
        const meshes = bakeTemplate(template, [matrix]);
        for (const mesh of meshes) {
          mesh.name = `snowgun-${spot.kind}`;
          root.add(mesh);
        }
        detailRoots[i] = root;
        return {
          root,
          dispose() {
            for (const mesh of meshes) mesh.geometry.dispose();
            detailRoots[i] = null;
          },
        };
      },
    };
  });
  const residency = new SceneryResidency(group, chunks, {
    rangeM: 300,
    graceSec: 5,
    buildsPerUpdate: 1,
  });
  return {
    group,
    update(camera: THREE.Camera) {
      residency.update(camera, performance.now() / 1000);
      proxies.forEach((proxy, i) => {
        proxy.visible = !detailRoots[i]?.visible;
      });
    },
    stats: () => residency.stats(),
    dispose() {
      disposed = true;
      residency.dispose();
      drum.dispose();
      support.dispose();
      yellow.dispose();
      grey.dispose();
      group.removeFromParent();
    },
  };
}
