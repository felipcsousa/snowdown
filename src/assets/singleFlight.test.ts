import { describe, expect, it } from 'vitest';
import { createSingleFlightLoader } from './singleFlight';

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
} {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createSingleFlightLoader (P12.1 D)', () => {
  it('chamadas simultâneas compartilham UMA operação (preload do menu + Play)', async () => {
    let calls = 0;
    const gate = deferred<number>();
    const load = createSingleFlightLoader(async (): Promise<number> => {
      calls += 1;
      return gate.promise;
    });

    const menuWarmUp = load(); // showModeMenu
    const gameStart = load(); // start(), enquanto a primeira ainda voa
    gate.resolve(7);
    await expect(menuWarmUp).resolves.toBe(7);
    await expect(gameStart).resolves.toBe(7);
    expect(calls).toBe(1); // nenhuma carga duplicada
  });

  it('sucesso fica cacheado: chamadas seguintes não refazem o trabalho', async () => {
    let calls = 0;
    const load = createSingleFlightLoader(async () => {
      calls += 1;
      return 'bundle';
    });
    await expect(load()).resolves.toBe('bundle');
    await expect(load()).resolves.toBe('bundle');
    await expect(load()).resolves.toBe('bundle');
    expect(calls).toBe(1);
  });

  it('rejeição NÃO deixa preso: a próxima chamada roda de novo e pode dar certo', async () => {
    let calls = 0;
    let failFirst = true;
    const load = createSingleFlightLoader(async (): Promise<string> => {
      calls += 1;
      if (failFirst) {
        failFirst = false;
        throw new Error('GLB indisponível');
      }
      return 'ok';
    });

    await expect(load()).rejects.toThrow('GLB indisponível');
    // tentativa posterior apropriada: refaz a operação em vez de replay da rejeição
    await expect(load()).resolves.toBe('ok');
    expect(calls).toBe(2);
  });

  it('nova sessão (novo warm-up) não duplica enquanto a anterior está em voo', async () => {
    let calls = 0;
    const gate = deferred<null>();
    const load = createSingleFlightLoader(async () => {
      calls += 1;
      return gate.promise;
    });
    const first = load();
    const second = load();
    const third = load();
    gate.resolve(null);
    await Promise.all([first, second, third]);
    expect(calls).toBe(1);
  });
});
