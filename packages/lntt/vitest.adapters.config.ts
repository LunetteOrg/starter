import { defineConfig } from 'vitest/config'

// The adapter tests of lntt: one *.test.ts beside its adapter in src/, against the real service
// (docs/adr/lntt-architecture.md#tests). GitHub's run only where a sandbox is configured, in CI,
// and skip saying so elsewhere. The level `adapters` of tests.levels runs them with this file.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // A write to GitHub waits 1.2 s after the one before it.
    testTimeout: 120_000,
  },
})
