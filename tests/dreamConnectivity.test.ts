import { beforeAll, describe, expect, it } from 'vitest';
import { loadDreamContent, type DreamContent } from './helpers/dream';
import {
  buildResortGraph,
  pisteCircuit,
  type ResortGraph,
  type TerrainSampler,
} from '../src/simulation/mountain/connectivity';

/**
 * P12.2 Fase B — the resort navigation circuit, checked geometrically on the
 * real surface. For EVERY piste: start → finish → (skateable traverse) →
 * lift boarding → exit → (descent) → back to the start gate. No leg may
 * require sustained uphill — skate only pushes on flats (≤ 4° windows).
 *
 * The graph is built ONCE (surface sampling raycasts the full terrain mesh)
 * and the sampler memoizes by rounded coordinate — legs overlap heavily on
 * the base pad.
 */

const ALL_PISTES = [
  'piste-dream-main',
  'piste-dream-village',
  'piste-dream-pinguino',
  'piste-dream-zorros',
  'piste-dream-mirador',
] as const;

let content: DreamContent;
let graph: ResortGraph;

beforeAll(async () => {
  content = await loadDreamContent();
  const memo = new Map<string, number>();
  const base = content.terrain.groundYAt;
  const sampler: TerrainSampler = (x, z) => {
    const key = `${Math.round(x * 2)},${Math.round(z * 2)}`;
    let y = memo.get(key);
    if (y === undefined) {
      y = base(x, z);
      memo.set(key, y);
    }
    return y;
  };
  graph = buildResortGraph(content.definition, { sampler, sampleStep: 20 });
}, 300_000);

describe('P12.2 Fase B — grafo de conectividade do resort', () => {
  it('monta o grafo com pernas válidas (sem perfis quebrados)', () => {
    expect(graph.nodes.length).toBeGreaterThanOrEqual(11);
    expect(graph.edges.some((e) => e.kind === 'run')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'lift')).toBe(true);
    expect(graph.edges.some((e) => e.kind === 'traverse')).toBe(true);
    for (const edge of graph.edges) {
      expect(Number.isFinite(edge.lengthM), `perna ${edge.from}→${edge.to} finita`).toBe(true);
      if (edge.kind === 'traverse') {
        // Skate-only on flats, or carried momentum over short walls when the
        // leg descends overall (lane channels sit above their flanks).
        const skateable = edge.maxUphillDeg <= 4.0001;
        const carried = edge.avgGradeDeg > 0 && edge.maxUphillDeg <= 15.0001;
        expect(
          skateable || carried,
          `${edge.from}→${edge.to} (up=${edge.maxUphillDeg.toFixed(1)}°)`,
        ).toBe(true);
      } else {
        expect(edge.maxUphillDeg, `${edge.from}→${edge.to}`).toBeLessThanOrEqual(4.0001);
      }
    }
  });

  for (const pisteId of ALL_PISTES) {
    it(`circuito completo existe para ${pisteId}`, () => {
      const circuit = pisteCircuit(
        content.definition,
        { sampler: content.terrain.groundYAt },
        pisteId,
        undefined,
        graph,
      );
      expect(circuit.problem ?? 'ok', `circuito de ${pisteId}`).toBe('ok');
      expect(circuit.hops).toHaveLength(4);
      const [run, toBoarding, lift, back] = circuit.hops;
      expect(run!.kind).toBe('run');
      expect(toBoarding!.kind).toBe('traverse');
      expect(lift!.kind).toBe('lift');
      expect(back!.to).toBe(content.definition.pistes.find((p) => p.id === pisteId)!.startRegionId);
    });
  }

  it('todo finish drena até algum embarque por perna skateável', () => {
    const boardingIds = new Set(
      content.definition.regions.filter((r) => r.kind === 'lift-boarding').map((r) => r.id),
    );
    for (const finish of content.definition.regions.filter((r) => r.kind === 'run-finish')) {
      const drained = graph.edges.some(
        (e) => e.kind === 'traverse' && e.from === finish.id && boardingIds.has(e.to),
      );
      expect(drained, `finish ${finish.id} sem drenagem até um embarque`).toBe(true);
    }
  });

  it('P12.2 B: embarque do Pinguino Express fica no piso drenado da bacia (≈150 m)', () => {
    const boarding = content.definition.regions.find((r) => r.id === 'lift-board-pinguino')!;
    const ground = content.terrain.groundYAt(boarding.position.x, boarding.position.z);
    // Pad level — the old site sat ~70 m up the runout ramp (impossible climb
    // from every finish drain).
    expect(ground).toBeLessThan(175);
  });

  it('todas as cabeceiras são alcançáveis a partir de algum desembarque', () => {
    const traverseFrom = (fromId: string): string[] =>
      graph.edges.filter((e) => e.kind === 'traverse' && e.from === fromId).map((e) => e.to);
    const reachableFromExits = new Set<string>();
    const queue = content.definition.spawnPoints.map((s) => s.id);
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (reachableFromExits.has(id)) continue;
      reachableFromExits.add(id);
      queue.push(...traverseFrom(id));
    }
    for (const start of content.definition.regions.filter((r) => r.kind === 'run-start')) {
      expect(reachableFromExits.has(start.id), `cabeceira ${start.id} inalcançável dos exits`).toBe(
        true,
      );
    }
  });
});
