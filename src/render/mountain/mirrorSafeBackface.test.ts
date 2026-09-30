import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  EMISSIVEMAP_FRAGMENT_MIRROR_SAFE,
  MAP_FRAGMENT_MIRROR_SAFE,
  mirrorSafeBackface,
} from './mirrorSafeBackface';

/**
 * Guarda do patch de verso legível (out/asset-fix-prompts/10-texto-espelhado-verso.md):
 *
 * 1. `onBeforeCompile` recebe o fragment com os `#include` AINDA NÃO
 *    expandidos, então o patch troca `#include <map_fragment>` e
 *    `#include <emissivemap_fragment>` por cópias locais com a linha de
 *    amostragem invertida no verso. Se a cópia local divergir do chunk do
 *    three instalado (upgrade, por exemplo), o patch viraria no-op silencioso
 *    ou perderia linhas do upstream — os testes abaixo falham antes.
 * 2. O patch troca os dois includes (map e emissiveMap) e deixa intacto um
 *    shader sem as linhas alvo.
 * 3. O programa pachado tem `customProgramCacheKey` própria, distinta da de
 *    um material sem patch.
 * 4. A fiação continua nos 3 materiais afetados.
 */

const here = dirname(fileURLToPath(import.meta.url));
const threeRoot = resolve(here, '../../../node_modules/three');
const MAP_CALL = 'texture2D( map, vMapUv )';
const EMISSIVE_CALL = 'texture2D( emissiveMap, vEmissiveMapUv )';

/** Corpo do template literal de um chunk `export default /* glsl *` `...`;`. */
const chunkSource = (name: string): string => {
  const file = readFileSync(resolve(threeRoot, 'src/renderers/shaders/ShaderChunk', name), 'utf8');
  const start = file.indexOf('`');
  const end = file.lastIndexOf('`');
  return file.slice(start + 1, end);
};

/** Desfaz o flip para comparar com o chunk upstream. */
const unflip = (glsl: string): string =>
  glsl
    .replace('gl_FrontFacing ? vMapUv : vec2( 1.0 - vMapUv.x, vMapUv.y )', 'vMapUv')
    .replace(
      'gl_FrontFacing ? vEmissiveMapUv : vec2( 1.0 - vEmissiveMapUv.x, vEmissiveMapUv.y )',
      'vEmissiveMapUv',
    );

describe('mirrorSafeBackface', () => {
  it('as cópias locais dos chunks são o chunk do three instalado só com a amostragem invertida', () => {
    const upstreamMap = chunkSource('map_fragment.glsl.js');
    const upstreamEmissive = chunkSource('emissivemap_fragment.glsl.js');
    // Sanidade: o upstream ainda tem a chamada que o patch inverte.
    expect(unflip(MAP_FRAGMENT_MIRROR_SAFE) + upstreamMap).toContain(MAP_CALL);
    expect(unflip(EMISSIVEMAP_FRAGMENT_MIRROR_SAFE) + upstreamEmissive).toContain(EMISSIVE_CALL);
    // Sincronização byte a byte (normalizando só as bordas do template).
    expect(unflip(MAP_FRAGMENT_MIRROR_SAFE).trim()).toBe(upstreamMap.trim());
    expect(unflip(EMISSIVEMAP_FRAGMENT_MIRROR_SAFE).trim()).toBe(upstreamEmissive.trim());
  });

  it('o artefato que o browser importa (build/three.module.js) embute os mesmos chunks', () => {
    const served = readFileSync(resolve(threeRoot, 'build/three.module.js'), 'utf8');
    expect(served).toContain(MAP_CALL);
    expect(served).toContain(EMISSIVE_CALL);
  });

  it('troca os dois includes e não altera shader sem as linhas alvo', () => {
    const standard = mirrorSafeBackface(new THREE.MeshStandardMaterial());
    const shader = {
      fragmentShader: [
        '#include <map_fragment>',
        '#include <emissivemap_fragment>',
      ].join('\n'),
    };
    standard.onBeforeCompile!(shader as never, {} as never);
    expect(shader.fragmentShader).toContain(
      'gl_FrontFacing ? vMapUv : vec2( 1.0 - vMapUv.x, vMapUv.y )',
    );
    expect(shader.fragmentShader).toContain(
      'gl_FrontFacing ? vEmissiveMapUv : vec2( 1.0 - vEmissiveMapUv.x, vEmissiveMapUv.y )',
    );
    expect(shader.fragmentShader).not.toContain('#include <map_fragment>');
    expect(shader.fragmentShader).not.toContain('#include <emissivemap_fragment>');
    // O corpo do chunk segue presente (decode sRGB, multiplicação).
    expect(shader.fragmentShader).toContain('diffuseColor *= sampledDiffuseColor;');
    expect(shader.fragmentShader).toContain('totalEmissiveRadiance *= emissiveColor.rgb;');

    // MeshBasicMaterial não tem emissivemap: só o include de map é trocado.
    const basic = mirrorSafeBackface(new THREE.MeshBasicMaterial());
    const basicShader = { fragmentShader: 'vec4 d = vec4( 1.0 );\n#include <map_fragment>' };
    basic.onBeforeCompile!(basicShader as never, {} as never);
    expect(basicShader.fragmentShader).toContain('gl_FrontFacing ? vMapUv');
    expect(basicShader.fragmentShader).not.toContain('#include <map_fragment>');
    expect(basicShader.fragmentShader.startsWith('vec4 d = vec4( 1.0 );')).toBe(true);

    // Sem os includes alvo, o shader passa intacto (replace no-op seguro).
    const bare = { fragmentShader: 'gl_FragColor = vec4( 1.0 );' };
    standard.onBeforeCompile!(bare as never, {} as never);
    expect(bare.fragmentShader).toBe('gl_FragColor = vec4( 1.0 );');
  });

  it('marca o programa com cache key própria, distinta de material sem patch', () => {
    const patched = mirrorSafeBackface(new THREE.MeshBasicMaterial());
    const plain = new THREE.MeshBasicMaterial();
    expect(patched.customProgramCacheKey()).toBe('mirror-safe-backface');
    expect(patched.customProgramCacheKey()).not.toBe(plain.customProgramCacheKey());
  });

  it('os 3 materiais afetados continuam com a fiação do helper', () => {
    const wiring: ReadonlyArray<[string, RegExp]> = [
      ['pinepeak/languageFaces.ts', /mirrorSafeBackface\(this\.material\)/],
      ['Signs.ts', /mirrorSafeBackface\(panelMat\)/],
      ['pinepeak/pinepeakPisteFurniture.ts', /mirrorSafeBackface\(bannerMat\)/],
    ];
    for (const [rel, re] of wiring) {
      expect(readFileSync(resolve(here, rel), 'utf8')).toMatch(re);
    }
  });
});
