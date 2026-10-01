import type { TreeInstance } from './pinepeakForest';

export interface FoliageRider {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  active: boolean;
}
export interface FoliageTouch {
  x: number;
  z: number;
  time: number;
  strength: number;
}

/** Local spatial queries and swept contact: fast riders cannot skip a branch. */
export class FoliageContact {
  private readonly cells = new Map<string, TreeInstance[]>();
  private readonly cooldown = new Map<TreeInstance, number>();
  private previous: FoliageRider['position'] | null = null;
  constructor(trees: readonly TreeInstance[]) {
    for (const tree of trees) {
      const key = `${Math.floor(tree.x / 16)}:${Math.floor(tree.z / 16)}`;
      const list = this.cells.get(key) ?? [];
      list.push(tree);
      this.cells.set(key, list);
    }
  }
  update(rider: FoliageRider, time: number): FoliageTouch[] {
    const b = rider.position;
    const a = this.previous;
    this.previous = rider.active ? { ...b } : null;
    const speed = Math.hypot(rider.velocity.x, rider.velocity.z);
    if (!rider.active || !a || speed < 0.5 || Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > 12)
      return [];
    for (const [tree, until] of this.cooldown) if (until <= time) this.cooldown.delete(tree);
    const touches: FoliageTouch[] = [];
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const length2 = dx * dx + dz * dz;
    // Eight metres covers the largest scaled crown in this mountain.
    for (
      let x = Math.floor((Math.min(a.x, b.x) - 8) / 16);
      x <= Math.floor((Math.max(a.x, b.x) + 8) / 16);
      x++
    ) {
      for (
        let z = Math.floor((Math.min(a.z, b.z) - 8) / 16);
        z <= Math.floor((Math.max(a.z, b.z) + 8) / 16);
        z++
      ) {
        for (const tree of this.cells.get(`${x}:${z}`) ?? []) {
          if (this.cooldown.has(tree)) continue;
          const t =
            length2 > 0
              ? Math.max(0, Math.min(1, ((tree.x - a.x) * dx + (tree.z - a.z) * dz) / length2))
              : 0;
          const distance = Math.hypot(a.x + dx * t - tree.x, a.z + dz * t - tree.z);
          const height = a.y + (b.y - a.y) * t - tree.y;
          const crown = 2.9 * tree.scale + 0.35;
          if (
            distance < 0.95 * tree.scale + 0.35 ||
            distance > crown ||
            height < 0.3 * tree.scale ||
            height > 8 * tree.scale
          )
            continue;
          const strength = Math.min(1, speed / 14) * (0.3 + 0.7 * (1 - distance / crown));
          touches.push({ x: tree.x, z: tree.z, time, strength });
          this.cooldown.set(tree, time + 0.9);
        }
      }
    }
    return touches;
  }
}
