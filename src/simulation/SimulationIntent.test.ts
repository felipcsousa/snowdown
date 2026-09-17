import { describe, expect, it } from 'vitest';
import { Simulation } from './Simulation';
import { StubPhysicsWorld } from '../../tests/helpers/StubPhysicsWorld';
import { DEFAULT_TUNING } from './tuning/SnowboardTuning';
import { createInputSnapshot } from './state/InputSnapshot';

function makeSim(): Simulation {
  return new Simulation({ physics: new StubPhysicsWorld() });
}

describe('Simulation — mapeamento de intent', () => {
  it('intent.pressure = min(heel, toe): pressão dos dois lados = peso sem viés de edge', () => {
    const sim = makeSim();

    const lopsided = createInputSnapshot(1);
    lopsided.heelPressure = 0.4;
    lopsided.toePressure = 1;
    sim.applyInput(lopsided);
    sim.step();
    expect(sim.lastIntent.pressure).toBeCloseTo(0.4, 6);
    expect(sim.lastIntent.heelEdge).toBeCloseTo(0.4, 6);
    expect(sim.lastIntent.toeEdge).toBe(1);

    const both = createInputSnapshot(2);
    both.heelPressure = 0.8;
    both.toePressure = 0.8;
    sim.applyInput(both);
    sim.step();
    // No Pro, heel == toe deixa de significar grip zero: commitment = 0.8.
    expect(sim.lastIntent.pressure).toBeCloseTo(0.8, 6);
  });
});

describe('Simulation — buffer de pop (sim-time)', () => {
  it('press pouco antes do pouso dispara no primeiro tick em solo, exatamente uma vez', () => {
    const sim = makeSim();
    for (let i = 0; i < 90; i++) sim.step(); // assenta no chão

    // Pop inicial: pula de verdade (vy ~ +4.5 m/s ao longo do boardUp).
    const jump = createInputSnapshot(1);
    jump.jump = true;
    jump.jumpPressed = true;
    sim.applyInput(jump);
    sim.step();
    expect(sim.state.player.velocity.y).toBeGreaterThan(3);

    // Cai, e ainda no ar (o probe só re-grounded ~0.25 m antes do toque)
    // pressiona de novo — a borda chega no ar, dentro da janela de buffer
    // (DEFAULT_TUNING.popBufferMs).
    const samples: { grounded: boolean; vy: number }[] = [];
    let seq = 2;
    let pressedAt = -1;
    for (let tick = 0; tick < 200; tick++) {
      const input = createInputSnapshot(seq);
      seq += 1;
      const player = sim.state.player;
      if (pressedAt < 0 && !player.grounded && player.velocity.y < -3) {
        input.jumpPressed = true;
        input.jump = true;
        pressedAt = tick;
      }
      sim.applyInput(input);
      sim.step();
      samples.push({ grounded: sim.state.player.grounded, vy: sim.state.player.velocity.y });
    }
    expect(pressedAt).toBeGreaterThanOrEqual(0); // o press aéreo aconteceu

    // Exatamente UM salto de vy > 3 no resto do voo: o pop bufferizado,
    // aplicado no primeiro tick em que a física viu o chão. O pouso real
    // depois disso clampa vy de ~−2 para 0 (delta < 3) e não conta; o pop
    // inicial aconteceu antes destas amostras.
    let pops = 0;
    let firstBufferedPopAt = -1;
    for (let i = 1; i < samples.length; i++) {
      const previous = samples[i - 1]!;
      const current = samples[i]!;
      if (current.vy - previous.vy > 3) {
        pops += 1;
        if (firstBufferedPopAt < 0) firstBufferedPopAt = i;
      }
    }
    expect(pops).toBe(1);
    // Dispara no primeiro tick viável após o press (dentro da janela, 11 ticks).
    expect(firstBufferedPopAt - pressedAt).toBeLessThanOrEqual(
      Math.ceil((DEFAULT_TUNING.popBufferMs / 1000) * 60) + 2,
    );
  });

  it('press aéreo fora da janela expira sem disparar', () => {
    const sim = makeSim();
    for (let i = 0; i < 90; i++) sim.step();

    const jump = createInputSnapshot(1);
    jump.jumpPressed = true;
    sim.applyInput(jump);
    sim.step(); // no ar, subindo

    // Segura input neutro por bastante tempo: a janela (180 ms) expira
    // bem antes do pouso (~0.9 s) e o pop não acontece de novo.
    let spikesAfterJump = 0;
    for (let tick = 0; tick < 150; tick++) {
      const previous = sim.state.player.velocity.y;
      const grounded = sim.state.player.grounded;
      sim.applyInput(createInputSnapshot(10 + tick));
      sim.step();
      const current = sim.state.player.velocity.y;
      if (grounded && previous > -0.5 && current - previous > 3) spikesAfterJump += 1;
    }
    expect(spikesAfterJump).toBe(0);
  });
});

describe('Simulation — buffer de skate (sim-time)', () => {
  it('press aéreo fica armado por skateBufferMs e expira', () => {
    const sim = makeSim();
    for (let i = 0; i < 90; i++) sim.step();

    const jump = createInputSnapshot(1);
    jump.jumpPressed = true;
    sim.applyInput(jump);
    sim.step(); // no ar

    const armed: boolean[] = [];
    for (let tick = 0; tick < 24; tick++) {
      const input = createInputSnapshot(2 + tick);
      // tick 6: já fora da margem do probe (grounded false de verdade).
      if (tick === 6) input.skatePressed = true;
      sim.applyInput(input);
      sim.step();
      armed.push(sim.lastIntent.skate);
    }
    // Armado pelos ~12 ticks da janela de 200 ms a partir do press, depois some.
    expect(armed[6]).toBe(true);
    expect(armed[17]).toBe(true);
    expect(armed[18]).toBe(false);
    expect(armed[23]).toBe(false);
  });
});
