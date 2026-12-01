import { defineConfig } from 'vitest/config'

// The adapter tests of lntt: one *.test.ts beside its adapter in src/, against the real service
// (when GitHub's tests run is in docs/adr/lntt-architecture.md#tests). The level `adapters` of
// tests.levels, and the `adapters` job of ci.yml, run them with this file.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // A write to GitHub waits 1.2 s after the one before it.
    testTimeout: 120_000,
  },
})
