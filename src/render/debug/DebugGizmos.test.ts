import { describe, expect, it } from 'vitest';
import { DebugGizmos, createGizmoToggles, gizmoToggleKeys } from './DebugGizmos';
import type { DebugGizmoData } from './DebugGizmos';

function data(overrides: Partial<DebugGizmoData> = {}): DebugGizmoData {
  return {
    position: { x: 0, y: 0.8, z: 0 },
    velocity: { x: 1, y: 0, z: 0 },
    groundNormal: { x: 0, y: 1, z: 0 },
    forward: { x: 0, y: 0, z: -1 },
    lateral: { x: 1, y: 0, z: 0 },
    steering: { x: 0, y: 0, z: -1 },
    ...overrides,
  };
}

describe('DebugGizmos', () => {
  it('começa desligado e o grupo fica invisível', () => {
    const gizmos = new DebugGizmos();
    expect(gizmos.group.visible).toBe(false);
    gizmos.update(data());
    expect(gizmos.group.visible).toBe(false);
    gizmos.dispose();
  });

  it('habilitado com todos os helpers ligados, todos visíveis', () => {
    const gizmos = new DebugGizmos();
    gizmos.setEnabled(true);
    gizmos.setToggles(createGizmoToggles(true));
    gizmos.update(data());
    expect(gizmos.group.visible).toBe(true);
    expect(gizmos.group.children.every((child) => child.visible)).toBe(true);
    gizmos.dispose();
  });

  it('surfaceNormal some quando airborne (sem ground normal)', () => {
    const gizmos = new DebugGizmos();
    gizmos.setEnabled(true);
    gizmos.setToggles(createGizmoToggles(true));
    gizmos.update(data({ groundNormal: null }));
    // ArrowHelper order: surfaceNormal é o primeiro filho adicionado
    expect(gizmos.group.children[0]!.visible).toBe(false);
    expect(gizmos.group.children[1]!.visible).toBe(true);
    gizmos.dispose();
  });

  it('steering null esconde apenas o steering', () => {
    const gizmos = new DebugGizmos();
    gizmos.setEnabled(true);
    gizmos.setToggles(createGizmoToggles(true));
    gizmos.update(data({ steering: null }));
    const last = gizmos.group.children[gizmos.group.children.length - 1]!;
    // arrow steering é o 5º adicionado; após ele vêm ray, collider, COM
    const steeringArrow = gizmos.group.children[4]!;
    expect(steeringArrow.visible).toBe(false);
    expect(last.visible).toBe(true);
    gizmos.dispose();
  });

  it('toggle individual desliga só o helper correspondente', () => {
    const gizmos = new DebugGizmos();
    gizmos.setEnabled(true);
    const toggles = createGizmoToggles(true);
    toggles.velocity = false;
    gizmos.setToggles(toggles);
    gizmos.update(data());
    expect(gizmos.group.children[1]!.visible).toBe(false); // velocity
    expect(gizmos.group.children[2]!.visible).toBe(true); // forward
    gizmos.dispose();
  });

  it('gizmoToggleKeys expõe a ordem 1..8 usada pelas teclas', () => {
    expect(gizmoToggleKeys()).toHaveLength(8);
    expect(gizmoToggleKeys()[0]).toBe('surfaceNormal');
    expect(gizmoToggleKeys()[7]).toBe('steering');
  });
});
