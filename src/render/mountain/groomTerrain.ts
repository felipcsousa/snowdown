/** Load-time, height-only grooming. XZ/topology and off-piste heights stay intact. */
export const GROOM_SMOOTHING = {
  iterations: 24,
  /** Diffusion time per pass (m²); capped locally for stability. */
  diffusionM2: 2,
  featherM: 16,
  detailRetention: 0,
  /** Soft limit protects sharp macro ridges from being treated as detail. */
  maxCorrectionM: 1.5,
} as const;

interface Neighbor {
  index: number;
  weight: number;
  distance: number;
  faces: number;
}

const smoothstep = (x: number): number => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/**
 * A planar cotangent Laplacian preserves tilted planes, unlike an unweighted
 * neighbor average on the adaptive GLB mesh. Two low passes form a compensated
 * macro surface (2 Lh - L²h): removed detail is (I-L)²h, so long-wavelength
 * curvature/summit shape is preserved rather than shrinking the mountain.
 * Diffusion uses XZ area, never the noisy 3D edge lengths. Boundary vertices
 * are fixed so the authored skirt seam cannot open.
 * Returns the feathered grooming mask for matching smooth/flat lighting.
 */
export function smoothGroomedTerrain(
  positions: Float32Array,
  indices: Uint32Array,
  groomW: Float32Array,
): Float32Array {
  const count = positions.length / 3;
  const neighbors = Array.from({ length: count }, () => new Map<number, Neighbor>());
  const areas = new Float64Array(count);
  const original = new Float64Array(count);
  const distance = new Float64Array(count).fill(Infinity);
  for (let i = 0; i < count; i++) {
    original[i] = positions[i * 3 + 1]!;
    if (groomW[i]! >= 0.9) distance[i] = 0;
  }
  const edge = (a: number, b: number, weight: number): void => {
    const found = neighbors[a]!.get(b);
    if (found) {
      found.weight += weight;
      found.faces++;
    } else {
      neighbors[a]!.set(b, {
        index: b,
        weight,
        faces: 1,
        distance: Math.hypot(
          positions[a * 3]! - positions[b * 3]!,
          positions[a * 3 + 2]! - positions[b * 3 + 2]!,
        ),
      });
    }
  };
  for (let t = 0; t < indices.length; t += 3) {
    const triangle = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    for (let k = 0; k < 3; k++) {
      const a = triangle[k]!;
      const b = triangle[(k + 1) % 3]!;
      const c = triangle[(k + 2) % 3]!;
      const ux = positions[a * 3]! - positions[c * 3]!;
      const uz = positions[a * 3 + 2]! - positions[c * 3 + 2]!;
      const vx = positions[b * 3]! - positions[c * 3]!;
      const vz = positions[b * 3 + 2]! - positions[c * 3 + 2]!;
      const doubleArea = Math.abs(ux * vz - uz * vx);
      if (doubleArea < 1e-8) continue;
      const cotangent = (ux * vx + uz * vz) / doubleArea;
      edge(a, b, cotangent);
      edge(b, a, cotangent);
      areas[a] = areas[a]! + doubleArea / 6;
    }
  }
  const graph = neighbors.map((entries) => [...entries.values()]);
  const boundary = graph.map((edges) => edges.some((e) => e.faces === 1));
  // Grow a metric feather beyond the groom core; retain the authored UV fade
  // wherever it is wider. Jacobi propagation avoids vertex-order dependence.
  for (let pass = 0; pass < Math.ceil(GROOM_SMOOTHING.featherM); pass++) {
    const next = distance.slice();
    for (let i = 0; i < count; i++) {
      for (const e of graph[i]!) {
        next[i] = Math.min(next[i]!, distance[e.index]! + e.distance);
      }
    }
    distance.set(next);
  }
  const blend = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    blend[i] = boundary[i]
      ? 0
      : Math.max(smoothstep(groomW[i]!), 1 - smoothstep(distance[i]! / GROOM_SMOOTHING.featherM));
  }
  const lowPass = (input: Float64Array): Float64Array => {
    let current = input.slice();
    let next = new Float64Array(count);
    for (let pass = 0; pass < GROOM_SMOOTHING.iterations; pass++) {
      for (let i = 0; i < count; i++) {
        let laplacian = 0;
        let total = 0;
        for (const e of graph[i]!) {
          // Delaunay XZ terrain has nonnegative summed cotangents; clamp tiny
          // negative weights (or obtuse imported edges) to keep diffusion stable.
          const w = Math.max(0, e.weight);
          laplacian += w * (current[e.index]! - current[i]!);
          total += w;
        }
        const step =
          total > 0 && areas[i]! > 0 && !boundary[i]
            ? Math.min(GROOM_SMOOTHING.diffusionM2 / (2 * areas[i]!), 0.5 / total)
            : 0;
        next[i] = current[i]! + step * laplacian;
      }
      [current, next] = [next, current];
    }
    return current;
  };
  const low = lowPass(original);
  const broad = lowPass(low);
  for (let i = 0; i < count; i++) {
    const macro = 2 * low[i]! - broad[i]!;
    const detail = original[i]! - macro;
    const correction =
      GROOM_SMOOTHING.maxCorrectionM * Math.tanh(detail / GROOM_SMOOTHING.maxCorrectionM);
    positions[i * 3 + 1] =
      original[i]! - correction * blend[i]! * (1 - GROOM_SMOOTHING.detailRetention);
  }
  return blend;
}
