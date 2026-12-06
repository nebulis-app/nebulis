/**
 * scripts/stellarium-files.json is the list of what public/stellarium ships with: the same set for web, Docker and the Mac app.
 * These tests pin the rules (what is in the base set) and, where a copy exists, that it is exactly the list.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs script, no type declarations
import { available, compare, isBase, readList, requiredTiles, DSS_FULL_ORDER, DSS_TILES, LIST } from '../../scripts/stellarium-files.mjs';
// @ts-expect-error plain .mjs script, no type declarations
import { rewriteText } from '../../scripts/stellarium-rewrite.mjs';

const HOST = 'cdn/stellarium.sfo2.cdn.digitaloceanspaces.com';
const list = readList() as { files: Array<{ path: string; size: number; sha256: string; via: 'cdn' | 'vendor' }>; frontend: string; engine: string } | null;

describe('base set rules', () => {
  it('keeps the engine data and the first DSS levels, and leaves out what is fetched on demand', () => {
    expect(isBase(`${HOST}/stellarium-web/libswe-1/stars/base/properties`)).toBe(true);
    expect(isBase(`${HOST}/surveys/dss/v1/properties`)).toBe(true);
    expect(isBase(`${HOST}/surveys/dss/v1/Norder3/Dir0/Npix5.webp`)).toBe(true);
    expect(isBase(`${HOST}/surveys/dss/v1/Norder4/Dir0/Npix5.webp`)).toBe(false);
    expect(isBase(`${HOST}/surveys/gaia/v3/Norder5/Dir0/Npix5.eph`)).toBe(false);
    expect(isBase(`${HOST}/stellarium-web/libswe-1/asset_pack_extended/stars/x`)).toBe(false);
    expect(isBase('index.html')).toBe(false);
  });

  it('requires every tile of the DSS level, so the sky picture has no holes', () => {
    const tiles = requiredTiles() as string[];
    expect(DSS_FULL_ORDER).toBe(3);
    expect(tiles).toHaveLength(DSS_TILES);
    expect(DSS_TILES).toBe(768);
    expect(new Set(tiles).size).toBe(768);
    expect(tiles.every(t => isBase(t))).toBe(true);
  });

  it('rewrites idempotently, so a download and a capture end up the same', () => {
    const page = '<html><body><script type="module" src="https://stellarium.sfo2.cdn.digitaloceanspaces.com/a.js" crossorigin></script></body></html>';
    const once = rewriteText('index.html', page);
    expect(once).toContain('/stellarium/cdn/stellarium.sfo2.cdn.digitaloceanspaces.com/a.js');
    expect(once).not.toContain('https://stellarium.sfo2');
    expect(rewriteText('index.html', once)).toBe(once);
  });
});

describe('stellarium-files.json', () => {
  it.skipIf(!list)('lists the complete DSS level and nothing outside the base set', () => {
    const paths = list!.files.map(f => f.path);
    for (const tile of requiredTiles() as string[]) expect(paths, tile).toContain(tile);
    expect(paths.filter(p => !isBase(p))).toEqual([]);
    expect(list!.frontend).toBeTruthy();
    expect(list!.engine).toMatch(/^libswe-/);
  });

  // The public repo has no scripts/stellarium-vendor (the sync leaves it out; it tracks public/stellarium instead).
  const vendor = path.join(path.dirname(LIST), 'stellarium-vendor');
  it.skipIf(!list || !fs.existsSync(vendor))('has a repo copy, with the listed bytes, for every file it marks "vendor"', () => {
    const vendored = list!.files.filter(f => f.via === 'vendor');
    expect(vendored.length).toBeGreaterThan(0);
    for (const f of vendored) {
      const file = path.join(vendor, f.path);
      expect(fs.existsSync(file), f.path).toBe(true);
      expect(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), f.path).toBe(f.sha256);
    }
  });

  it.skipIf(!available())('is exactly what public/stellarium holds', () => {
    const diff = compare(list);
    expect(diff, 'Run: npm run stellarium:install (or --update after a new mirror)').toEqual({ missing: [], changed: [], extra: [] });
  });
});
