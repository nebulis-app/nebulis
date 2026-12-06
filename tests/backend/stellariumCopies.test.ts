/**
 * public/stellarium holds gitignored copies of the scripts in scripts/stellarium-*.js (the sky map's frame script, the
 * Control sky's overlay). The page serves the copy, so an edit that was never copied is silently not running. This
 * fails until `npm run stellarium:sync` has been run. Skipped where there is no mirror or no sources (a public checkout).
 */
import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs script, no type declarations
import { available, staleFiles } from '../../scripts/stellarium-sync.mjs';

describe('public/stellarium copies', () => {
  it.skipIf(!available())('are the same as their sources', () => {
    expect(staleFiles(), 'Run: npm run stellarium:sync').toEqual([]);
  });
});
