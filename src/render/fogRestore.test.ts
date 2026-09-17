import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FogRestore, OVERVIEW_FOG_FAR, OVERVIEW_FOG_NEAR } from './fogRestore';

function makeFog(near = 480, far = 5400): { fog: THREE.Fog; restore: FogRestore } {
  const fog = new THREE.Fog(0xffffff, near, far);
  return { fog, restore: new FogRestore(fog) };
}

describe('FogRestore — névoa da câmera F5 (P12.1 C)', () => {
  it('ativar F5 empurra a névoa para o range overview', () => {
    const { fog, restore } = makeFog();
    restore.setEnabled(true);
    expect(fog.near).toBe(OVERVIEW_FOG_NEAR);
    expect(fog.far).toBe(OVERVIEW_FOG_FAR);
  });

  it('permanecer VÁRIOS quadros ativo não corrompe o range salvo (idempotência)', () => {
    const { fog, restore } = makeFog();
    restore.setEnabled(true);
    // o Renderer chama setOverviewCamera TODO quadro enquanto ativo:
    // 60 "quadros" seguidos não podem re-salvar o range overview
    for (let frame = 0; frame < 60; frame++) restore.setEnabled(true);
    expect(fog.near).toBe(OVERVIEW_FOG_NEAR);
    restore.setEnabled(false);
    expect(fog.near).toBe(480);
    expect(fog.far).toBe(5400);
  });

  it('desativar F5 restaura EXATAMENTE os parâmetros normais', () => {
    const { fog, restore } = makeFog(650, 7200);
    restore.setEnabled(true);
    restore.setEnabled(false);
    expect(fog.near).toBe(650);
    expect(fog.far).toBe(7200);
  });

  it('repetir o ciclo diversas vezes restaura sempre os mesmos valores', () => {
    const { fog, restore } = makeFog(100, 2000);
    for (let cycle = 0; cycle < 8; cycle++) {
      restore.setEnabled(true);
      for (let frame = 0; frame < 3 + cycle; frame++) restore.setEnabled(true);
      expect(fog.near).toBe(OVERVIEW_FOG_NEAR);
      restore.setEnabled(false);
      restore.setEnabled(false);
      expect(fog.near).toBe(100);
      expect(fog.far).toBe(2000);
    }
  });

  it('chamadas repetidas de DESATIVADO também são no-op seguro', () => {
    const { fog, restore } = makeFog(300, 4000);
    for (let i = 0; i < 10; i++) restore.setEnabled(false);
    expect(fog.near).toBe(300);
    expect(fog.far).toBe(4000);
    expect(restore.isEnabled).toBe(false);
  });

  it('mudança legítima no range normal (setFogRange) sobrevive ao ciclo F5', () => {
    const { fog, restore } = makeFog(650, 7200);
    // o mapa dream aperta a névoa depois do boot (GameApp.setFogRange)
    restore.stashRange(480, 5400);
    fog.near = 480;
    fog.far = 5400;

    restore.setEnabled(true);
    for (let frame = 0; frame < 120; frame++) restore.setEnabled(true);
    restore.setEnabled(false);
    expect(fog.near).toBe(480);
    expect(fog.far).toBe(5400);
  });

  it('mudança legítica ENQUANTO o overview está ativo re-stasheia sem tocar o fog vivo', () => {
    const { fog, restore } = makeFog(650, 7200);
    restore.setEnabled(true);
    restore.stashRange(480, 5400); // re-stash com overview ativo
    expect(fog.near).toBe(OVERVIEW_FOG_NEAR); // vivo continua overview
    restore.setEnabled(false);
    expect(fog.near).toBe(480); // sai com o range novo
    expect(fog.far).toBe(5400);
  });
});
