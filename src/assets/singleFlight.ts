/**
 * Single-flight async loader (P12.1 D): concurrent callers share ONE
 * in-flight/settled operation — a preload started in the menu must not be
 * duplicated when the game start asks for the same resource.
 *
 * Per-resource: create one loader per operation; every call replays the
 * FIRST call's promise (args are assumed constant — e.g. no-arg loads).
 * On rejection the cached promise is DISCARDED, so a later attempt runs the
 * operation again instead of staying forever pinned to a rejected promise.
 */
export function createSingleFlightLoader<Args extends unknown[], T>(
  operation: (...args: Args) => Promise<T>,
): (...args: Args) => Promise<T> {
  let inFlight: Promise<T> | null = null;
  return (...args: Args): Promise<T> => {
    if (!inFlight) {
      inFlight = operation(...args).catch((error: unknown) => {
        inFlight = null; // failure must not pin the cache
        throw error;
      });
    }
    return inFlight;
  };
}
