import { defineConfig } from 'vitest/config'

// The sandbox tests of lntt: one *.sandbox.ts beside its adapter in src/, against an external
// service on a sandbox account reached with a token (docs/adr/lntt-architecture.md#tests). The level
// `sandbox` of tests.levels, and the `sandbox-tests` job of ci.yml, run them with this file; they
// run on pushes to the default branch alone, never in `pnpm test` (docs/process/ci.md#the-github-sandbox).
export default defineConfig({
  test: {
    include: ['src/**/*.sandbox.ts'],
    // A write to GitHub waits 1.2 s after the one before it.
    testTimeout: 120_000,
  },
})
