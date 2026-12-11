import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

// Run the workers in English, whatever the machine's locale. Several tests check
// strings built with Intl (month names, "1 hour ago", "0.4") against English text,
// and on a French machine they read "janv.", "il y a 1 heure" and "0,4". Node's
// ICU picks its default locale from these variables when a process starts, so
// they are set here, before Vitest forks its workers, and not in a setup file.
process.env.LC_ALL = 'en_US.UTF-8';
process.env.LANG = 'en_US.UTF-8';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    // tests/lab needs the Docker lab (npm run lab:up); it has its own config, vitest.lab.config.ts.
    exclude: ['**/node_modules/**', 'tests/lab/**'],
    // The test environment is chosen per file with a
    // `// @vitest-environment jsdom` docblock. This config previously used
    // `environmentMatchGlobs: [['tests/frontend/**', 'jsdom']]`, but Vitest 4
    // removed that option and ignores unknown keys silently, so every frontend
    // test was in fact running under `node` and DOM globals (localStorage,
    // matchMedia) were undefined. The docblock is the supported replacement;
    // files that render React declare it explicitly.
    setupFiles: ['tests/setup.ts'],
    // Wipe leftover <repo>/.test-tmp scratch dirs once before the suite so a
    // previously crashed run doesn't accumulate husks in the repo root.
    globalSetup: ['tests/globalSetup.ts'],
    // Isolate tests from the dev database — paths.ts reads DATA_DIR at module
    // load time, so this must be set here (worker env) not in a setupFile.
    env: {
      DATA_DIR: path.join(process.cwd(), '.test-data'),
    },
    // Test files run in parallel. Each worker has its own copy of the SQLite database (tests/setup.ts), so
    // one file's cleanup cannot race another's. Anything else two files could share (a fixed port, a fixed
    // folder) has to be made unique per file.
    // A stray `.only` would silently narrow the suite and leave CI green.
    allowOnly: false,
    // 5 s is Vitest's default and too close to what the slow files take: bcrypt hashes a password at
    // cost 12 and several files serve real HTTP from a listening socket. Under ten parallel workers a
    // 15 s ceiling still catches a hang, and a busy machine stops looking like a broken test.
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      // A red run is the one where a coverage regression most needs to be visible.
      reportOnFailure: true,
      // `src/lib` and `src/hooks` are plain TypeScript the frontend tests can reach, so they
      // are measured. Components and pages are layout, covered from outside by Playwright.
      include: ['server/**/*.ts', 'src/lib/**/*.ts', 'src/hooks/**/*.ts'],
      exclude: [
        'server/index.ts',         // startup wiring, not unit-testable
        'server/routes/openapi.ts', // static spec literal
        '**/*.d.ts',
        '**/node_modules/**',
      ],
      // Floors are set just under actual coverage (re-check with `--coverage`
      // and ratchet up as coverage climbs) so a real regression trips CI
      // instead of hiding under a multi-point cushion. `server/lib/**` gets
      // its own, higher floor: without it, routes/'s near-0% (architectural:
      // routes are thin, tested via the lib/ functions they delegate to)
      // blends into the global average and could mask a
      // regression in lib/'s actual business logic while the blended number
      // still clears the global floor.
      // Actual minus about two points, so a real regression trips CI. Measured 2026-12-06 on main
      // (stmts / branches / funcs / lines): all measured files 77.8 / 71.3 / 77.7 / 79.8,
      // server/lib 84.9 / 77.8 / 87.5 / 87.6, src 60.8 / 59.5 / 52.5 / 61.1 (2026-11-01: 72.5 /
      // 65.8 / 72.8 / 74.1, server/lib 81.4 / 74.2 / 86.1, src 49.0 / 47.7 / 40.6). The global
      // figure blends server and src, so the per-area floors below are the ones that carry the promise.
      thresholds: {
        statements: 75,
        branches: 69,
        functions: 75,
        lines: 77,
        'server/lib/**': {
          statements: 82,
          branches: 75,
          functions: 85,
          lines: 85,
        },
        'src/**': {
          statements: 58,
          branches: 57,
          functions: 50,
          lines: 59,
        },
      },
      reporter: ['text', 'json', 'html'],
    },
  },
});
