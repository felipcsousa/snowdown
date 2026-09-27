import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type * as THREE from 'three';
import { buildGrayboxBundle } from './grayboxBundle';
import { buildDreamBundle } from './dreamBundle';
import { StubPhysicsWorld } from '../../tests/helpers/StubPhysicsWorld';
import { buildDreamTerrain } from '../simulation/mountain/dream/dreamMountain';

/** Biblioteca real do Blender (parse CPU, sem WebGL — padrão do helper
 *  elColorado.ts): o dressing exige os templates nomeados do GLB. */
let libraryCache: Promise<THREE.Group> | null = null;
function loadDreamLibrary(): Promise<THREE.Group> {
  libraryCache ??= new Promise((resolvePromise, reject) => {
    const path = resolve(
      dirname(new URL(import.meta.url).pathname),
      '../../public/assets/dream/dream-library.glb',
    );
    const buffer = readFileSync(path);
    new GLTFLoader().parse(
      buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
      '',
      (gltf) => resolvePromise(gltf.scene),
      reject,
    );
  });
  return libraryCache;
}

describe('MountainBundle — graybox fixture (P12.1 C1)', () => {
  it('expõe a definition do fixture com associações válidas para o RunSystem', () => {
    const bundle = buildGrayboxBundle();
    expect(bundle.definition.id).toBe('graybox');
    const starts = bundle.definition.regions.filter((r) => r.kind === 'run-start');
    expect(starts).toHaveLength(3);
    for (const start of starts) {
      expect(start.finishRegionIds.length).toBeGreaterThan(0);
    }
  });

  it('worldSetup cria o arena (heightfield + player) sem tocar em render', () => {
    const bundle = buildGrayboxBundle();
    const physics = new StubPhysicsWorld();
    const handles = bundle.worldSetup(physics);
    expect(handles.player).toBeDefined();
    expect(physics.heightfield).not.toBeNull(); // terreno do fixture
  });
});

describe('MountainBundle — dream (a montanha do jogo)', () => {
  it(
    'definition íntegra + colliders de obstáculos assados (props + dressing + torres)',
    async () => {
      const bundle = await buildDreamBundle({
        terrain: Promise.resolve(buildDreamTerrain()), // síncrono; single-flight é do GameApp
        library: loadDreamLibrary(),
      });

      // 4 linhas, cada uma com associação explícita (contrato P12.1 B)
      const starts = bundle.definition.regions.filter((r) => r.kind === 'run-start');
      expect(starts).toHaveLength(4);
      for (const start of starts) {
        expect(start.finishRegionIds).toHaveLength(1);
      }
      expect(bundle.definition.lifts).toHaveLength(3);

      // worldSetup: trimesh do terreno + trimesh de obstáculos (o stub guarda
      // o último criado — o de props, criado depois do terreno)
      const physics = new StubPhysicsWorld();
      const handles = bundle.worldSetup(physics);
      expect(handles.player).toBeDefined();
      expect(physics.trimesh).not.toBeNull();
      expect(physics.trimesh!.indices.length).toBeGreaterThan(0);
    },
    30000,
  );

  it('rejeição da library aborta o bundle (mesma superfície de falha do assembly antigo)', async () => {
    const bundle = await buildDreamBundle({
      terrain: Promise.resolve(buildDreamTerrain()),
      library: Promise.reject(new Error('sem biblioteca')),
    }).catch(() => null);
    // O GameApp transformaria essa rejeição em STG-ERR — o bundle não pode
    // engolir a falha nem montar um mundo sem dressing por conta própria.
    expect(bundle).toBeNull();
  });

  it('marcadores de estágio (STG:*) preservados na ordem do boot', async () => {
    const stages: string[] = [];
    const library = loadDreamLibrary(); // já resolvida/cacheada: estágios seguem
    await buildDreamBundle({
      terrain: Promise.resolve(buildDreamTerrain()),
      library,
      onStage: (label) => stages.push(label),
    });
    expect(stages).toEqual([
      'STG:dream-await-bundle',
      'STG:dream-extract',
      'STG:dream-await-library',
      'STG:dream-dressing',
    ]);
  }, 60_000);
});
