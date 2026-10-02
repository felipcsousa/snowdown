import { describe, expect, it } from 'vitest';
import { StubPhysicsWorld } from './helpers/StubPhysicsWorld';
import type { BodyHandle, PhysicsWorld, RayHit } from '../src/physics/PhysicsWorld';
import { ASSIST_BY_MODE } from '../src/simulation/controls/ControlTypes';
import { FIXED_DT } from '../src/simulation/config';
import { Simulation } from '../src/simulation/Simulation';
import { GroundProbeSystem } from '../src/simulation/systems/GroundProbeSystem';
import { SurfaceFollowSystem } from '../src/simulation/systems/SurfaceFollowSystem';
import { createInputSnapshot } from '../src/simulation/state/InputSnapshot';
import { sanitizeVec3, isFiniteVec3 } from '../src/simulation/state/Vec3';
import type { PlayerState } from '../src/simulation/state/PlayerState';
import { createPlayerState } from '../src/simulation/state/PlayerState';
import { syntheticMountain } from './helpers/syntheticMountain';
import { createTerrainGrid } from '../src/simulation/mountain/TerrainGrid';
import type { ArenaHandles } from '../src/simulation/systems/WorldSetup';
import type { WorldSetup } from '../src/simulation/Simulation';
import type { Vec3 } from '../src/simulation/state/Vec3';

/**
 * R2 physics/sim hardening: CCD drop, terminal velocity cap, NaN guards and
 * the boarding-preserves-fall semantics.
 */

/** Arena plana (altura 60) com spawn numa posição dada — mini fixture local. */
function flatGroundAt(spawn: Vec3): WorldSetup {
  return (physics: PhysicsWorld): ArenaHandles => {
    const terrain = createTerrainGrid(24, 24, 10, -120, -120);
    terrain.heights.fill(60);
    const ground = physics.createTerrainCollider(terrain);
    const player = physics.createBody({
      bodyType: 'dynamic',
      shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
      position: { ...spawn },
      lockRotations: true,
      friction: 0,
    });
    return { ground, player, spawn: { ...spawn } };
  };
}

/** PhysicsWorld whose downward rays always return the given hit (or null). */
class FixedRaycastPhysics extends StubPhysicsWorld {
  constructor(private readonly hit: RayHit | null) {
    super();
  }
  override raycast(): RayHit | null {
    return this.hit;
  }
}

/**
 * Poisons exactly ONE getLinvel read: the 2nd call of the 1st tick is the
 * Simulation readback after integration (call #1 is the snowboard model's).
 */
class NaNLinvelReadbackPhysics extends StubPhysicsWorld {
  private linvelReads = 0;
  override getLinvel(handle: BodyHandle): Vec3 {
    this.linvelReads += 1;
    if (this.linvelReads === 2) return { x: NaN, y: NaN, z: NaN };
    return super.getLinvel(handle);
  }
}

function testHandle(physics: PhysicsWorld): BodyHandle {
  return physics.createBody({
    bodyType: 'dynamic',
    shape: { kind: 'capsule', halfHeight: 0.5, radius: 0.3 },
    position: { x: 0, y: 1, z: 0 },
    lockRotations: true,
  });
}

// ---------------------------------------------------------------------------
// NaN guards (pure helpers + probe/retain/readback)
// ---------------------------------------------------------------------------

describe('sanitizeVec3 / isFiniteVec3 (pure)', () => {
  it('valores finitos passam; qualquer componente não finita cai no fallback', () => {
    const fine: Vec3 = { x: 1, y: -2, z: 3 };
    expect(isFiniteVec3(fine)).toBe(true);
    expect(sanitizeVec3(fine, { x: 0, y: 0, z: 0 })).toEqual(fine);

    const fallback: Vec3 = { x: 7, y: 8, z: 9 };
    expect(sanitizeVec3({ x: NaN, y: 0, z: 0 }, fallback)).toEqual(fallback);
    expect(sanitizeVec3({ x: 1, y: Infinity, z: 0 }, fallback)).toEqual(fallback);
    expect(sanitizeVec3({ x: 1, y: 2, z: -Infinity }, fallback)).toEqual(fallback);
    expect(isFiniteVec3({ x: NaN, y: 0, z: 0 })).toBe(false);
  });
});

describe('GroundProbeSystem — normal não finita é tratada como sem contato', () => {
  it('normal NaN → airborne; normal finita → grounded', () => {
    const nanPhysics = new FixedRaycastPhysics({
      distance: 0.3,
      normal: { x: NaN, y: NaN, z: NaN },
    });
    const okPhysics = new FixedRaycastPhysics({ distance: 0.3, normal: { x: 0, y: 1, z: 0 } });

    const nanPlayer: PlayerState = createPlayerState({ x: 0, y: 1, z: 0 });
    new GroundProbeSystem(nanPhysics, testHandle(nanPhysics)).sense(
      { x: 0, y: 1, z: 0 },
      FIXED_DT,
      nanPlayer,
    );
    expect(nanPlayer.grounded).toBe(false);
    expect(nanPlayer.airtimeSec).toBeGreaterThan(0);

    const okPlayer: PlayerState = createPlayerState({ x: 0, y: 1, z: 0 });
    new GroundProbeSystem(okPhysics, testHandle(okPhysics)).sense(
      { x: 0, y: 1, z: 0 },
      FIXED_DT,
      okPlayer,
    );
    expect(okPlayer.grounded).toBe(true);
  });
});

describe('SurfaceFollowSystem — normal não finita aborta a retenção', () => {
  it('NaN no hit → continua airborne (sem snap, sem launch); normal boa → reattach', () => {
    const makePrevCurr = () => ({
      prev: createPlayerState({ x: 0, y: 1, z: 0 }),
      curr: createPlayerState({ x: 0, y: 1.05, z: 0 }),
    });

    const nanPhysics = new FixedRaycastPhysics({
      distance: 1.0,
      normal: { x: NaN, y: 1, z: 0 },
    });
    const a = makePrevCurr();
    a.prev.grounded = true;
    a.curr.grounded = false;
    const nanHandle = testHandle(nanPhysics);
    new SurfaceFollowSystem(
      nanPhysics,
      nanHandle,
      new GroundProbeSystem(nanPhysics, nanHandle),
    ).retain(a.prev, a.curr, FIXED_DT);
    expect(a.curr.grounded).toBe(false); // segurança: nada foi escrito

    const okPhysics = new FixedRaycastPhysics({ distance: 1.0, normal: { x: 0, y: 1, z: 0 } });
    const b = makePrevCurr();
    b.prev.grounded = true;
    b.curr.grounded = false;
    const okHandle = testHandle(okPhysics);
    new SurfaceFollowSystem(okPhysics, okHandle, new GroundProbeSystem(okPhysics, okHandle)).retain(
      b.prev,
      b.curr,
      FIXED_DT,
    );
    expect(b.curr.grounded).toBe(true);
  });
});

describe('Simulation readback — NaN do engine é contido', () => {
  it('linvel não finita no readback → estado mantém velocidade válida (zero) e corpo é zerado', () => {
    const physics = new NaNLinvelReadbackPhysics();
    const simulation = new Simulation({ physics, worldSetup: flatGroundAt({ x: 0, y: 2, z: 0 }) });
    simulation.applyInput(createInputSnapshot(0));
    simulation.step();

    const player = simulation.state.player;
    expect(Number.isFinite(player.position.x)).toBe(true);
    expect(Number.isFinite(player.position.y)).toBe(true);
    expect(Number.isFinite(player.position.z)).toBe(true);
    expect(player.velocity).toEqual({ x: 0, y: 0, z: 0 }); // fallback, não NaN
    // o corpo em si foi zerado: a leitura seguinte já é finita
    const physicsVelocity = physics.getLinvel(simulation.playerBody);
    expect(isFiniteVec3(physicsVelocity)).toBe(true);
    expect(physicsVelocity).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('SurfaceFollowSystem — vertical capsule on a sloped contact', () => {
  it('retains normal-dependent support and stores the actual ray contact point', () => {
    const n = { x: 0, y: Math.SQRT1_2, z: Math.SQRT1_2 };
    const physics = new FixedRaycastPhysics({ distance: 1.06, normal: n });
    const handle = testHandle(physics);
    const probe = new GroundProbeSystem(physics, handle);
    const prev = createPlayerState({ x: 0, y: 2, z: 0 });
    const curr = createPlayerState({ x: 0, y: 2.1, z: 0 });
    prev.grounded = true;
    new SurfaceFollowSystem(physics, handle, probe).retain(prev, curr, FIXED_DT);
    const surfaceY = 2.1 - 1.06;
    expect(curr.grounded).toBe(true);
    expect(curr.position.y - surfaceY).toBeCloseTo(0.5 + 0.3 / n.y + 0.05);
    expect(curr.groundPoint.y).toBeCloseTo(surfaceY);
  });
});

// ---------------------------------------------------------------------------
// Boarding preserves the fall (3g); condition clears only on disembark
// ---------------------------------------------------------------------------

describe('Simulação — condição do rider sobrevive ao embarque', () => {
  it('queda → embarca FALLEN → desembarque reseta para RIDING', () => {
    const definition = syntheticMountain();
    const spawn = definition.spawnPoints.find((point) => point.id === 'spawn-lift-base')!.position;
    const physics = new StubPhysicsWorld();
    const simulation = new Simulation({
      physics,
      worldSetup: flatGroundAt({ ...spawn }),
      mountain: definition,
      controlMode: 'simple',
      assist: ASSIST_BY_MODE.simple,
    });

    // 1. queda dura: teleporta 60 m acima e deixa bater (impacto > fallImpactMs)
    physics.setTranslation(simulation.playerBody, { x: spawn.x, y: spawn.y + 60, z: spawn.z });
    for (let tick = 0; tick < 240; tick++) {
      simulation.applyInput(createInputSnapshot(tick));
      simulation.step();
      if (simulation.state.player.condition === 'FALLEN') break;
    }
    expect(simulation.state.player.condition).toBe('FALLEN');
    expect(simulation.state.player.controlAuthority).toBe(0);

    // 2. assentado na neve, embarca: FALLEN PRESERVA ao entrar no lift
    for (let tick = 0; tick < 120; tick++) {
      const input = createInputSnapshot(1000 + tick);
      input.interactPressed = true; // F
      simulation.applyInput(input);
      simulation.step();
      if (simulation.state.transport.status === 'LIFT_BOARDING') break;
    }
    expect(simulation.state.transport.status).toBe('LIFT_BOARDING');
    expect(simulation.state.player.condition).toBe('FALLEN');
    expect(simulation.state.player.controlAuthority).toBe(0);

    // 3. desembarque: a condição some (transport devolveu o corpo são)
    let skipSent = false;
    for (let tick = 0; tick < 400; tick++) {
      const input = createInputSnapshot(2000 + tick);
      if (!skipSent && simulation.state.transport.status === 'ON_LIFT') {
        input.liftSkipPressed = true;
        skipSent = true;
      }
      simulation.applyInput(input);
      simulation.step();
      if (skipSent && simulation.state.transport.status === 'RIDING') break;
    }
    expect(skipSent).toBe(true);
    expect(simulation.state.player.condition).toBe('RIDING');
    expect(simulation.state.player.controlAuthority).toBe(1);
    expect(simulation.mountainSystems!.liftSystem.completedRides).toHaveLength(1);
  });
});
