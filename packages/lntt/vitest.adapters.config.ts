import { defineConfig } from 'vitest/config'

// The adapter tests of lntt: one *.test.ts beside its adapter in src/, against a service CI starts
// on its own (git, the file system and processes in a temp dir) and with no secret
// (docs/adr/lntt-architecture.md#tests). The level `adapters` of tests.levels runs them with this
// file, in `pnpm test`: on every pull request's `ci` job and in `pnpm ci:local`. A test against an
// external service is a *.sandbox.ts, of vitest.sandbox.config.ts.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
})
