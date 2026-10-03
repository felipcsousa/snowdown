import { describe, expect, it } from 'vitest';
import { buildGameHudModel, type GameHudContext } from './gameHudModel';
import { createSimulationState } from '../simulation/state/SimulationState';
import type { MountainDefinition } from '../simulation/mountain/MountainDefinition';

const DEFINITION: MountainDefinition = {
  id: 'test',
  name: 'Test Peak',
  spawnPoints: [],
  pistes: [],
  lifts: [
    {
      id: 'lift-a',
      name: 'Teleférico A',
      type: 'chairlift',
      path: [
        { x: 0, y: 500, z: 0 },
        { x: 0, y: 900, z: -400 },
      ],
      bottomStation: { x: 0, y: 500, z: 0 },
      topStation: { x: 0, y: 900, z: -400 },
      speedMetersPerSecond: 5,
      boardingRegionId: 'board-a',
      exitSpawnId: 'top',
      seatDropM: 2,
    },
  ],
  regions: [
    { id: 'board-a', kind: 'lift-boarding', position: { x: 0, y: 500, z: 0 }, radius: 10 },
  ],
  signs: [],
};

function ctx(over: Partial<GameHudContext> = {}): GameHudContext {
  return {
    // Out of every lift boarding zone: offers are the prompt here.
    state: createSimulationState({ x: 0, y: 500, z: -20 }),
    definition: DEFINITION,
    score: 0,
    combo: 1,
    tokensGot: 0,
    tokensTotal: 12,
    runPiste: null,
    altitude: { baseM: 1450, scale: 1 },
    inputDevice: 'keyboard',
    interactOffer: null,
    ...over,
  };
}

/** The rider standing in the lift's boarding zone. */
function atLiftZone(): GameHudContext {
  const c = ctx();
  c.state.player.position.z = -2;
  return c;
}

/** The context button offer (the lesson/room/guide the controller saw). */
const LESSON = { kind: 'lesson', subject: 'Lia' } as const;

describe('gameHudModel — interact offers, worded per device', () => {
  it('keyboard asks with F', () => {
    const hud = buildGameHudModel(ctx({ interactOffer: LESSON }));
    expect(hud.prompt).toBe('Aperte F para ter aula com Lia');
    expect(hud.promptAction).toBe('interact');
  });

  it('gamepad asks with Y', () => {
    const hud = buildGameHudModel(ctx({ inputDevice: 'gamepad', interactOffer: LESSON }));
    expect(hud.prompt).toBe('Aperte Y para ter aula com Lia');
  });

  it('touch says the short verb the context button stands for', () => {
    const base = { inputDevice: 'touch' as const };
    expect(buildGameHudModel(ctx({ ...base, interactOffer: LESSON })).prompt).toBe(
      'Ter aula com Lia',
    );
    expect(
      buildGameHudModel(ctx({ ...base, interactOffer: { kind: 'lesson-repeat', subject: 'Lia' } }))
        .prompt,
    ).toBe('Repetir a aula com Lia');
    expect(buildGameHudModel(ctx({ ...base, interactOffer: { kind: 'lodge' } })).prompt).toBe(
      'Entrar no alojamento',
    );
    expect(buildGameHudModel(ctx({ ...base, interactOffer: { kind: 'guide' } })).prompt).toBe(
      'Falar com o guia de heliski',
    );
    expect(
      buildGameHudModel(ctx({ ...base, interactOffer: { kind: 'pickup', subject: 'modelos' } }))
        .prompt,
    ).toBe('Pegar o modelos');
  });

  it('the keyboard and gamepad wording of every offer stays the old one', () => {
    expect(
      buildGameHudModel(ctx({ interactOffer: { kind: 'lesson-repeat', subject: 'Lia' } })).prompt,
    ).toBe('Aperte F para repetir a aula com Lia');
    expect(buildGameHudModel(ctx({ interactOffer: { kind: 'lodge' } })).prompt).toBe(
      'Aperte F para entrar no alojamento',
    );
    expect(buildGameHudModel(ctx({ interactOffer: { kind: 'guide' } })).prompt).toBe(
      'Aperte F para falar com o guia de heliski',
    );
    expect(
      buildGameHudModel(ctx({ inputDevice: 'gamepad', interactOffer: { kind: 'lodge' } })).prompt,
    ).toBe('Aperte Y para entrar no alojamento');
  });
});

describe('gameHudModel — lift prompts, worded per device', () => {
  it('a stopped rider is asked to board, with the button of the device', () => {
    expect(buildGameHudModel(atLiftZone()).prompt).toBe('Aperte F para pegar o Teleférico A');
    expect(buildGameHudModel({ ...atLiftZone(), inputDevice: 'gamepad' }).prompt).toBe(
      'Aperte Y para pegar o Teleférico A',
    );
    expect(buildGameHudModel({ ...atLiftZone(), inputDevice: 'touch' }).prompt).toBe(
      'Pegar o Teleférico A',
    );
  });

  it('a fast rider is told to brake, per device', () => {
    const fast = (): GameHudContext => {
      const c = atLiftZone();
      c.state.player.velocity.x = 10;
      return c;
    };
    expect(buildGameHudModel(fast()).prompt).toBe('Freie (Shift) para embarcar no Teleférico A');
    expect(buildGameHudModel({ ...fast(), inputDevice: 'gamepad' }).prompt).toBe(
      'Freie (B) para embarcar no Teleférico A',
    );
    expect(buildGameHudModel({ ...fast(), inputDevice: 'touch' }).prompt).toBe(
      'Puxe para trás para embarcar no Teleférico A',
    );
  });

  it('on the chair, touch gets the skip verb, keyboard the G/H line', () => {
    const onLift = () => {
      const c = ctx();
      c.state.transport.status = 'ON_LIFT';
      c.state.transport.liftId = 'lift-a';
      c.state.transport.rideProgress = 0.5;
      return c;
    };
    const keyboard = buildGameHudModel(onLift());
    expect(keyboard.prompt).toBe('G  acelerar   ·   H  pular para o topo');
    expect(keyboard.promptAction).toBe('liftSkip');
    const touch = buildGameHudModel({ ...onLift(), inputDevice: 'touch' });
    expect(touch.prompt).toBe('Pular para o topo');
    expect(touch.promptAction).toBe('liftSkip');
  });

  it('an offer never shows while boarding or fallen', () => {
    const boarding = ctx({ interactOffer: LESSON });
    boarding.state.transport.status = 'LIFT_BOARDING';
    expect(buildGameHudModel(boarding).prompt).toBe('Embarcando… segure firme!');
    const fallen = ctx({ interactOffer: LESSON });
    fallen.state.player.condition = 'FALLEN';
    expect(buildGameHudModel(fallen).prompt).toBe('Caiu! Levantando…');
  });
});
