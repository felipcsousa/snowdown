import { describe, expect, it } from 'vitest';
import {
  controlAuthorityOf,
  evaluateFallTriggers,
  RiderConditionSystem,
} from './RiderConditionSystem';
import { DEFAULT_TUNING, type SnowboardTuning } from '../tuning/SnowboardTuning';
import { testPlayerState } from '../../../tests/helpers/testPlayerState';
import { FIXED_DT } from '../config';

const T: SnowboardTuning = DEFAULT_TUNING;

describe('evaluateFallTriggers — sinal pré-impacto (P8)', () => {
  it('pouso duro em plano dispara: o sinal vem de prev.velocity, não do pós-contato', () => {
    // curr.velocity.y é pós-resolução de contato (≈ 0) — o detector antigo
    // lia isso e perdía o impacto; prev.velocity é o último tick no ar.
    const prev = testPlayerState({ grounded: false, velocity: { x: 0, y: -10, z: -5 } });
    const curr = testPlayerState({ grounded: true, velocity: { x: 0, y: -0.2, z: -5 } });
    expect(evaluateFallTriggers(prev, curr, 0, T)).toBe(true);
  });

  it('pouso macio (pop, por exemplo) não dispara', () => {
    const prev = testPlayerState({ grounded: false, velocity: { x: 0, y: -4.5, z: 0 } });
    const curr = testPlayerState({ grounded: true });
    expect(evaluateFallTriggers(prev, curr, 0, T)).toBe(false);
  });

  it('pouso em encosta casado com velocidade projeta macio no normal (kicker pousável)', () => {
    // Encosta 20° descendo para −Z: N = (0, cos20°, −sin20°). Queda de vy −6
    // com velocidade frontal casada projeta quase nada no normal.
    const cos = Math.cos((20 * Math.PI) / 180);
    const sin = Math.sin((20 * Math.PI) / 180);
    const prev = testPlayerState({ grounded: false, velocity: { x: 0, y: -6, z: -16 } });
    const curr = testPlayerState({
      grounded: true,
      groundNormal: { x: 0, y: cos, z: -sin },
    });
    expect(evaluateFallTriggers(prev, curr, 0, T)).toBe(false);
  });

  it('acumular instância de skid instável sustentada dispara (edge catch)', () => {
    const prev = testPlayerState({ grounded: true });
    const curr = testPlayerState({ grounded: true });
    expect(evaluateFallTriggers(prev, curr, T.fallSkidMinSec - 1e-9, T)).toBe(false);
    expect(evaluateFallTriggers(prev, curr, T.fallSkidMinSec, T)).toBe(true);
  });
});

describe('RiderConditionSystem — FSM RIDING → FALLEN → RECOVERING → RIDING', () => {
  function skidding(): ReturnType<typeof testPlayerState> {
    const base = testPlayerState({
      grounded: true,
      velocity: { x: 12, y: 0, z: -2 }, // ~12.2 m/s
    });
    base.board.slipAngleDeg = 44;
    base.board.skidRatio = 0.9;
    return base;
  }

  it('queda por pouso duro: autoridade 0, recuperação rampeada, volta a RIDING', () => {
    const system = new RiderConditionSystem(T);
    const prev = testPlayerState({ grounded: false, velocity: { x: 0, y: -12, z: 0 } });
    const player = testPlayerState({ grounded: true });

    system.update(prev, player, FIXED_DT);
    expect(player.condition).toBe('FALLEN');
    expect(player.conditionSec).toBe(0);
    expect(player.controlAuthority).toBe(0);

    // avança no chão, sem novos gatilhos: FALLEN → RECOVERING → RIDING
    let sawRecovering = false;
    let sawRamp = false;
    for (let i = 0; i < 200; i++) {
      system.update(player, player, FIXED_DT);
      if (player.condition === 'RECOVERING') {
        sawRecovering = true;
        if (player.controlAuthority > 0 && player.controlAuthority < 1) sawRamp = true;
      }
    }
    expect(sawRecovering).toBe(true);
    expect(sawRamp).toBe(true); // "smoothly restores control"
    expect(player.condition).toBe('RIDING');
    expect(player.controlAuthority).toBe(1);
  });

  it('edge catch: skid instável sustentado em velocidade derruba o rider', () => {
    const system = new RiderConditionSystem(T);
    const player = skidding();

    system.update(player, player, FIXED_DT);
    expect(player.condition).toBe('RIDING'); // 1 tick não sustenta o gatilho

    // 0.25 s acumulados (folga para o acúmulo float de dt somado N vezes)
    for (let i = 0; i < 20; i++) system.update(player, player, FIXED_DT);
    expect(player.condition).toBe('FALLEN');
  });

  it('carve/skid normal NÃO derruba (slip abaixo do release)', () => {
    const system = new RiderConditionSystem(T);
    const carving = testPlayerState({ grounded: true });
    carving.board.slipAngleDeg = 6;
    carving.board.skidRatio = 0.4;
    for (let i = 0; i < 120; i++) system.update(carving, carving, FIXED_DT);
    expect(carving.condition).toBe('RIDING');
  });

  it('reset devolve RIDING com autoridade total (transição de lift)', () => {
    const system = new RiderConditionSystem(T);
    const prev = testPlayerState({ grounded: false, velocity: { x: 0, y: -12, z: 0 } });
    const player = testPlayerState({ grounded: true });
    system.update(prev, player, FIXED_DT);
    expect(player.condition).toBe('FALLEN');

    system.reset(player);
    expect(player.condition).toBe('RIDING');
    expect(player.conditionSec).toBe(0);
    expect(player.controlAuthority).toBe(1);
  });

  it('a queda come o horizontal de uma vez, sangra enquanto caído e pinna na recuperação', () => {
    const linvels: number[] = [];
    let translated = 0;
    const system = new RiderConditionSystem(
      T,
      {
        setLinvel: (_h, v) => linvels.push(v.x),
        setTranslation: () => {
          translated++;
        },
      },
      7,
    );
    const prev = testPlayerState({ grounded: false, velocity: { x: 0, y: -12, z: 0 } });
    const player = testPlayerState({ grounded: true, velocity: { x: 8, y: -1, z: -6 } });
    system.update(prev, player, FIXED_DT);
    expect(player.condition).toBe('FALLEN');
    // tick de transição: impacto (keep) e já o bleed exponencial por cima
    const keep = T.fallImpactSpeedKeep;
    const k = Math.exp(-T.fallSlideDampingPerSec * FIXED_DT);
    expect(Math.hypot(player.velocity.x, player.velocity.z)).toBeCloseTo(
      Math.hypot(8, -6) * keep * k,
      5,
    );
    // vertical intacta (a queda só come o horizontal)
    expect(player.velocity.y).toBe(-1);
    expect(linvels.length).toBe(2);

    // FALLEN: o slide continua sangrando a cada tick
    const before = Math.hypot(player.velocity.x, player.velocity.z);
    system.update(player, player, FIXED_DT);
    expect(Math.hypot(player.velocity.x, player.velocity.z)).toBeCloseTo(before * k, 5);

    // RECOVERING: o corpo fica pinnado onde o slide parou, velocidade zero
    // (conditionOf: a transição acontece dentro de update, fora do fluxo que
    // o TS enxerga — sem o helper o narrowing do loop barra a comparação)
    const conditionOf = (p: { condition: string }): string => p.condition;
    let pinnedAt: { x: number; z: number } | null = null;
    let ticks = 0;
    while (ticks < 400 && conditionOf(player) === 'FALLEN') {
      system.update(player, player, FIXED_DT);
      ticks++;
      if (conditionOf(player) === 'RECOVERING') {
        pinnedAt = { x: player.position.x, z: player.position.z };
      }
    }
    expect(conditionOf(player)).toBe('RECOVERING');
    expect(pinnedAt).not.toBeNull();
    expect(player.velocity.x).toBe(0);
    expect(player.velocity.z).toBe(0);
    expect(translated).toBeGreaterThan(0);
    // um tick depois o pin continua segurando o corpo no lugar
    player.position.x += 5;
    system.update(player, player, FIXED_DT);
    expect(player.position.x).toBe(pinnedAt!.x);
    expect(conditionOf(player)).toBe('RECOVERING');
  });
});

describe('controlAuthorityOf', () => {
  it('RIDING=1, FALLEN=0, RECOVERING rampeia 0→1 dentro da janela', () => {
    expect(controlAuthorityOf('RIDING', 0, T)).toBe(1);
    expect(controlAuthorityOf('FALLEN', 0.5, T)).toBe(0);
    expect(controlAuthorityOf('RECOVERING', 0, T)).toBe(0);
    const mid = controlAuthorityOf('RECOVERING', T.fallRecoverSec / 2, T);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(controlAuthorityOf('RECOVERING', T.fallRecoverSec, T)).toBe(1);
  });
});
