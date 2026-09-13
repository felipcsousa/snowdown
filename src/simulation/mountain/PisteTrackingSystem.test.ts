import { describe, expect, it } from 'vitest';
import { PisteTrackingSystem, segmentDistance } from './PisteTrackingSystem';
import { syntheticMountain } from '../../../tests/helpers/syntheticMountain';

const tracker = new PisteTrackingSystem(syntheticMountain());

describe('PisteTrackingSystem', () => {
  it('posição dentro da Blue retorna Blue', () => {
    const tracking = tracker.update(0, -400); // sobre a centerline da blue
    expect(tracking.currentPisteId).toBe('blue-test');
    expect(tracking.insideKnownPiste).toBe(true);
    expect(tracking.offPiste).toBe(false);
    expect(tracking.distanceFromCenterline).toBeCloseTo(0, 3);
  });

  it('posição fora das pistas retorna off-piste', () => {
    const tracking = tracker.update(500, -400);
    expect(tracking.insideKnownPiste).toBe(false);
    expect(tracking.offPiste).toBe(true);
    expect(tracking.currentPisteId).toBeNull();
    expect(tracking.nearestPisteId).not.toBeNull();
    expect(tracking.distanceFromCenterline).toBeGreaterThan(100);
  });

  it('entre pistas, nearest aponta a centerline mais próxima', () => {
    const tracking = tracker.update(150, -400); // 150 m da blue, 50 m da red
    expect(tracking.nearestPisteId).toBe('red-test');
    expect(tracking.distanceFromCenterline).toBeCloseTo(50, 3);
    expect(tracking.offPiste).toBe(true); // 50 m > meia-largura de qualquer uma
  });

  it('hysteresis: currentPiste persiste até sair da meia-largura + margem', () => {
    tracker.update(0, -200); // dentro da blue
    const edge = tracker.update(12, -200); // meia-largura 10 + margem 4 = 14
    expect(edge.currentPisteId).toBe('blue-test');
    const outside = tracker.update(20, -200); // 20 m > 14
    expect(outside.currentPisteId).toBeNull();
    expect(outside.offPiste).toBe(true);
  });

  it('segmentDistance: projeta corretamente em segmentos', () => {
    expect(segmentDistance(5, 0, 0, 0, 10, 0)).toBeCloseTo(0, 6); // dentro
    expect(segmentDistance(15, 0, 0, 0, 10, 0)).toBeCloseTo(5, 6); // além do fim
    expect(segmentDistance(0, 3, 0, 0, 10, 0)).toBeCloseTo(3, 6); // lateral
    expect(segmentDistance(1, 1, 0, 0, 0, 0)).toBeCloseTo(Math.SQRT2, 6); // segmento degenerado
  });
});
