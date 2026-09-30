import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // The PinePeak terrain bake runs in several suites; under a loaded
    // machine it can exceed vitest's 5 s default.
    testTimeout: 30_000,
  },
});
