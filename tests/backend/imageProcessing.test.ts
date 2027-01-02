import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import http from 'http';
import path from 'path';
import type { AddressInfo } from 'net';
import express from 'express';

// Isolated DATA_DIR before any server module loads (paths.ts reads it at import).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-image-processing-test-'));
  process.env.DATA_DIR = dir;
  // A stand-in for GraXpert, so these tests do not depend on what is installed here. `fail` beside it makes it fail.
  const tools = _fs.mkdtempSync(_path.join(_root, 'nebulis-fake-tools-'));
  const fake = _path.join(tools, 'GraXpert');
  _fs.writeFileSync(fake, `#!/bin/sh
if [ "$1" = "-v" ]; then echo "GraXpert version: 4.0.0 release: Test" >&2; exit 0; fi
if [ -f "${tools}/fail" ]; then echo "model did not load" >&2; exit 1; fi
echo "$@" >> "${tools}/runs"
if [ -f "${tools}/slow" ]; then sleep 1; fi
while [ $# -gt 1 ]; do [ "$1" = "-output" ] && out="$2"; shift; done
cp "$1" "$out.fits"
`, { mode: 0o755 });
  process.env.GRAXPERT_PATH = fake;
  return dir;
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { stmts } from '../../server/lib/library/objects';
import db, { resetLibraryData } from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';

let server: http.Server;
let baseUrl: string;
let role = 'admin';

import sharp from 'sharp';
import { imageEditsRouter } from '../../server/routes/imageEdits';
import { addProcessedImage, getAllProcessedImagesForObject } from '../../server/lib/library/processed';
import { createProcessingRun } from '../../server/lib/library/processingRuns';
import { prepare, readLinearImage, render, isStretched } from '../../server/lib/imageEdit/pipeline';
import { checkToolPath } from '../../server/lib/imageEdit/tools';
import { RecipeSchema, type Recipe } from '../../server/lib/imageEdit/schemas';
import { deleteProcessedImage } from '../../server/lib/library/processed';
import { autoRecipe, withOwnStarStretch, previewJpeg } from '../../server/lib/imageEdit/service';
import { getById } from '../../server/lib/dsoCatalog.js';
import { idForLibraryFile, isTelescopeStack } from '../../server/lib/imageEdit/sources';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { expectedRatios } from '../../server/lib/imageEdit/colorCatalog.js';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test-request';
    req.userId = 'test-user';
    req.userRole = role as typeof req.userRole;
    next();
  });
  app.use('/', imageEditsRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  role = 'admin';
  resetLibraryData();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
});

const post = (url: string, body: unknown, method = 'POST') =>
  fetch(`${baseUrl}${url}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** A float FITS; `value` gives each pixel of each plane. */
function fitsFile(width: number, height: number, planes: number, value: (x: number, y: number, p: number) => number, extra: [string, string][] = []): Buffer {
  const card = (k: string, v: string) => `${k.padEnd(8)}= ${v.padStart(20)}`.padEnd(80);
  const header = [
    card('SIMPLE', 'T'), card('BITPIX', '-32'), card('NAXIS', planes > 1 ? '3' : '2'), card('NAXIS1', String(width)), card('NAXIS2', String(height)),
    ...(planes > 1 ? [card('NAXIS3', String(planes))] : []), ...extra.map(([k, v]) => card(k, v)), 'END'.padEnd(80),
  ].join('');
  const data = Buffer.alloc(Math.ceil((width * height * planes * 4) / 2880) * 2880);
  for (let p = 0; p < planes; p++) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.writeFloatBE(value(x, y, p), ((p * height + y) * width + x) * 4);
  }
  return Buffer.concat([Buffer.from(header.padEnd(2880), 'ascii'), data]);
}

/** A faint noisy sky with a tint per color and one bright star: what a linear stack looks like. */
const sky = (x: number, y: number, p: number) => (x === 10 && y === 10 ? 60_000 : 600 + p * 300 + ((x * 7 + y * 13) % 50) * 4 - (x === 0 ? 400 : 0));

function seed(name = 'M42 stack.fit', bytes = fitsFile(120, 80, 3, sky)): string {
  stmts.upsertObject.run('M42', 'M42', 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  fs.mkdirSync(path.join(LIBRARY_DIR, 'M42'), { recursive: true });
  const temp = path.join(TEST_DATA_DIR, 'upload.tmp');
  fs.writeFileSync(temp, bytes);
  const run = createProcessingRun('M42', ['2026-12-07', '2026-12-09'], '', '', 'Nebulis');
  return addProcessedImage('M42', '2026-12-09', temp, name, 'application/fits', '', '', run.id).id;
}

describe('image pipeline', () => {
  const file = () => {
    const f = path.join(TEST_DATA_DIR, 'p.fit');
    fs.writeFileSync(f, fitsFile(120, 80, 3, sky));
    return f;
  };

  it('puts each color sky where Auto says, which removes the tint', () => {
    const image = readLinearImage(file());
    expect(isStretched(image)).toBe(false);
    const recipe = autoRecipe(true, true, false);
    const { rgb, width, height } = render(prepare(image, recipe), recipe, null);
    expect([width, height]).toEqual([120, 80]);
    for (let c = 0; c < 3; c++) {
      const values = Array.from({ length: width * height }, (_, i) => rgb[i * 3 + c] / 65535).sort((a, b) => a - b);
      expect(values[values.length >> 1]).toBeCloseTo(0.12, 1);
    }
  });

  it('crops by share of each side and reduces to the asked long side', () => {
    const image = readLinearImage(file());
    const recipe = { ...autoRecipe(true, true, false), crop: { left: 0.25, top: 0, right: 0.25, bottom: 0.5 } };
    const cut = prepare(image, recipe);
    expect(render(cut, recipe, null)).toMatchObject({ width: 60, height: 40 });
    expect(render(cut, recipe, 30)).toMatchObject({ width: 30, height: 20 });
  });

  it('takes a bottom-up file the right way up', () => {
    const f = path.join(TEST_DATA_DIR, 'b.fit');
    fs.writeFileSync(f, fitsFile(4, 4, 1, (_x, y) => y, [['ROWORDER', "'BOTTOM-UP'"]]));
    const { planes } = readLinearImage(f);
    expect([planes[0][0], planes[0][12]]).toEqual([1, 0]);
  });

  it('leaves saturation zero gray', () => {
    const image = readLinearImage(file());
    const { rgb } = render(image, { ...autoRecipe(true, true, false), adjust: { brightness: 0, contrast: 0, saturation: 0 } }, null);
    expect(rgb[300]).toBe(rgb[301]);
    expect(rgb[301]).toBe(rgb[302]);
  });

  it('knows a picture that is already stretched', () => {
    const f = path.join(TEST_DATA_DIR, 's.fit');
    fs.writeFileSync(f, fitsFile(50, 50, 1, x => x / 50));
    expect(isStretched(readLinearImage(f))).toBe(true);
  });
});

describe('background and color', () => {
  const linear = (value: (x: number, y: number, p: number) => number, planes = 3) => ({
    width: 320, height: 240,
    planes: Array.from({ length: planes }, (_, p) => Float32Array.from({ length: 320 * 240 }, (_, i) => value(i % 320, Math.floor(i / 320), p))),
  });
  const only = (change: Partial<Recipe>): Recipe => ({ ...autoRecipe(true, true, false), background: null, color: null, sharpen: null, adjust: { ...autoRecipe(true, true, false).adjust, localContrast: 0 }, ...change });
  const patch = (plane: Float32Array, x: number, y: number) => plane[y * 320 + x];

  it('takes a light-pollution slope and vignetting away, and leaves a galaxy in the middle', () => {
    const glow = (x: number, y: number) => 0.1 + x / 4000 - ((x - 160) ** 2 + (y - 120) ** 2) / 1_000_000;
    const galaxy = (x: number, y: number) => 0.2 * Math.exp(-((x - 160) ** 2 + (y - 120) ** 2) / 200);
    const out = prepare(linear((x, y) => glow(x, y) + galaxy(x, y) + ((x * 7 + y * 13) % 11) / 20_000, 1), only({ background: { method: 'native', smoothing: 0 } }));
    const corners = [patch(out.planes[0], 5, 5), patch(out.planes[0], 314, 5), patch(out.planes[0], 5, 234), patch(out.planes[0], 314, 234)];
    expect(Math.max(...corners) - Math.min(...corners)).toBeLessThan(0.005);
    expect(patch(out.planes[0], 160, 120) - corners[0]).toBeGreaterThan(0.18);
  });

  it('evens the sky color and gives an average star the color of one', () => {
    const star = (x: number, y: number) => (x % 20 < 3 && y % 20 < 3 ? 1 : 0);
    const image = linear((x, y, p) => [0.02, 0.03, 0.05][p] + ((x + y) % 7) / 10_000 + star(x, y) * [0.2, 0.3, 0.4][p]);
    const out = prepare(image, only({ color: { neutralSky: true, starBalance: true } }));
    const sky = out.planes.map(p => patch(p, 10, 10)), light = out.planes.map((p, c) => patch(p, 0, 0) - sky[c]);
    expect(Math.max(...sky) - Math.min(...sky)).toBeLessThan(0.001);
    expect(light[0] / light[1]).toBeCloseTo(expectedRatios(0.98)[0], 2);
    expect(light[2] / light[1]).toBeCloseTo(expectedRatios(0.98)[2], 2);
  });

  /** Round stars on a 40 px grid, each color's light spread as wide as it says, with the light a star of this BP-RP gives. */
  const field = (wide: number[], bpRp: number) => {
    const e = expectedRatios(bpRp);
    return linear((x, y, p) => 0.03 + ((x * 7 + y * 13) % 11) / 20_000
      + (0.8 * e[p] / wide[p] ** 2) * Math.exp(-(((x % 40) - 20) ** 2 + ((y % 40) - 20) ** 2) / (2 * wide[p] ** 2)));
  };
  /** The gains the color step used, read from how it scaled the brightest star pixel over the sky. */
  const gains = (image: ReturnType<typeof linear>) => {
    const out = prepare(image, only({ color: { neutralSky: true, starBalance: true, greenCast: false, greenFull: false, catalog: null } }));
    return out.planes.map((p, c) => (patch(p, 60, 60) - patch(p, 40, 40)) / (patch(image.planes[c], 60, 60) - patch(image.planes[c], 40, 40)));
  };

  it('leaves a field of ordinary stars as orange as it is, so a Sun-like star is white', () => {
    const [r, , b] = gains(field([1.5, 1.5, 1.5], 0.98));
    expect(r).toBeCloseTo(1, 1); expect(Math.abs(r - 1)).toBeLessThan(0.01);
    expect(Math.abs(b - 1)).toBeLessThan(0.01);
  });

  it('counts the light of a color that is spread wider than green', () => {
    // As bright in all, but blue is out of focus: weighing only the middle of a star would call for more blue, and turn a galaxy pink.
    const [r, , b] = gains(field([1.6, 1.5, 1.9], 0.98));
    expect(Math.abs(r - 1)).toBeLessThan(0.02);
    expect(Math.abs(b - 1)).toBeLessThan(0.03);
  });

  /** Hydrogen over most of the picture, bare sky along the left, and white stars. */
  const hydrogen = (red: number, blue = 0) => linear((x, y, p) => [0.03, 0.04, 0.035][p] + ((x * 7 + y * 13 + p * 5) % 11) / 20_000
    + (x > 60 ? [red, 0, blue][p] : 0) + 0.3 * Math.exp(-(((x % 40) - 20) ** 2 + ((y % 40) - 20) ** 2) / 4.5));
  const area = (image: ReturnType<typeof linear>, x0: number) => image.planes.map(p => {
    let sum = 0;
    for (let y = 72; y < 88; y++) for (let x = x0; x < x0 + 8; x++) sum += patch(p, x, y);
    return sum / 128;
  });

  it('takes the bare sky for neutral when hydrogen fills most of a picture', () => {
    const out = prepare(hydrogen(0.004), only({ color: { neutralSky: true, starBalance: true, greenCast: false, greenFull: false, catalog: null } }));
    const sky = area(out, 36), gas = area(out, 196);
    expect(Math.abs(sky[0] - sky[1])).toBeLessThan(0.0003);
    expect(gas[0] - gas[1]).toBeGreaterThan(0.003);
  });

  it('leaves the sky alone when it is short of blue as well', () => {
    const color = { neutralSky: true, starBalance: false, greenCast: false, greenFull: false, catalog: null };
    const out = prepare(hydrogen(0.004, 0.004), only({ color }));
    const sky = area(out, 36);
    expect(sky[1] - sky[0]).toBeGreaterThan(0.003);
  });

  it('removes all green without cutting the grain of a neutral sky', () => {
    let seed = 1;
    const grain = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
    const image = linear(() => 0.03 + 0.002 * (grain() + grain() + grain()));
    const color = { neutralSky: false, starBalance: false, greenCast: true, greenFull: true, catalog: null };
    const before = image.planes[1].reduce((s, v) => s + v, 0), after = prepare(image, only({ color, denoise: null })).planes[1].reduce((s, v) => s + v, 0);
    expect((before - after) / image.planes[1].length).toBeLessThan(0.0002);
  });

  it('removes all green from a hydrogen nebula in Natural, not from one with oxygen', () => {
    expect(autoRecipe(true, true, false, null, 'brightNebula', 'HII').color?.greenFull).toBe(true);
    for (const type of ['PN', 'SNR', 'RfN', 'G', null]) expect(autoRecipe(true, true, false, null, 'brightNebula', type).color?.greenFull).toBe(false);
  });

  it('keeps starlight pale in Natural once its colors are calibrated', () => {
    const strength = (profile: 'galaxy' | 'cluster' | 'brightNebula', color = true) => autoRecipe(true, color, false, null, profile).adjust.saturation;
    expect([strength('galaxy'), strength('cluster'), strength('brightNebula'), strength('galaxy', false)]).toEqual([0.75, 0.75, 1, 1]);
  });

  it('balances on the stars and is not pulled by a large red nebula', () => {
    // Round white stars on a red nebula that covers far more pixels than they do.
    const star = (x: number, y: number) => Math.exp(-(((x % 24) - 12) ** 2 + ((y % 24) - 12) ** 2) / 3);
    const nebula = (x: number, y: number) => 0.25 * Math.exp(-((x - 160) ** 2 + (y - 120) ** 2) / 8000);
    const image = linear((x, y, p) => 0.03 + ((x * 7 + y * 13) % 11) / 20_000 + nebula(x, y) * [1, 0.3, 0.2][p] + 0.3 * star(x, y));
    const out = prepare(image, only({ color: { neutralSky: true, starBalance: true } }));
    // A star far from the nebula: its light over its own surroundings.
    const light = out.planes.map(p => patch(p, 12, 12) - patch(p, 4, 4));
    expect(light[0] / light[1]).toBeCloseTo(expectedRatios(0.98)[0], 1);
    expect(light[2] / light[1]).toBeCloseTo(expectedRatios(0.98)[2], 1);
  });

  it('keeps a star its color through the linked stretch instead of washing it to white', () => {
    const hot = (x: number, y: number) => x >= 150 && x < 170 && y >= 110 && y < 130;
    const image = linear((x, y, p) => 0.02 + ((x * 7 + y * 13) % 11) / 20_000 + (hot(x, y) ? [0.004, 0.008, 0.012][p] : 0));
    // The patch is bluer than any star, so Fix star colors, which would hold it back, is off.
    const auto = only({}), recipe = { ...auto, stretch: auto.stretch && { ...auto.stretch, coreProtect: 0 }, adjust: { ...auto.adjust, starColor: 0, gasColor: 0 } };
    const rgb = render(image, recipe, null).rgb, i = (120 * 320 + 160) * 3;
    const plain = render(image, { ...recipe, stretch: recipe.stretch && { ...recipe.stretch, linked: false } }, null).rgb;
    // Over the sky the patch is blue to red as 3 to 1. Both sit on the same gray sky, so neither shows 3, but the kept color
    // stays well bluer than three plain curves, which squash it toward white.
    expect(rgb[i + 2] / rgb[i]).toBeGreaterThan(1.6);
    expect(plain[i + 2] / plain[i]).toBeLessThan(1.4);
  });

  it('leaves a clipped star core white, since its color there is the camera running out of room', () => {
    const core = (x: number, y: number) => x >= 157 && x < 163 && y >= 117 && y < 123;
    const image = linear((x, y, p) => (core(x, y) ? [0.9, 1, 0.95][p] : 0.02 + ((x * 7 + y * 13) % 11) / 20_000));
    const rgb = render(image, only({}), null).rgb, i = (120 * 320 + 160) * 3;
    expect(Math.min(rgb[i], rgb[i + 1], rgb[i + 2]) / 65535).toBeGreaterThan(0.95);
  });
});

describe('denoise', () => {
  const size = 160;
  /** A flat sky with pixel noise and one star. */
  const noisy = () => ({
    width: size, height: size,
    planes: [0, 1, 2].map(p => Float32Array.from({ length: size * size }, (_, i) =>
      (i === 80 * size + 80 ? 0.9 : 0.05 + (((i * 2654435761 + p * 97) % 1000) - 500) / 100_000))),
  });
  const spread = (values: ArrayLike<number>) => {
    const list = Array.from(values), mean = list.reduce((s, v) => s + v, 0) / list.length;
    return Math.sqrt(list.reduce((s, v) => s + (v - mean) ** 2, 0) / list.length);
  };
  const only = (denoise: Recipe['denoise']): Recipe => ({ ...autoRecipe(true, true, false), background: null, color: null, sharpen: null, denoise });
  const corner = (rgb: Uint16Array) => Array.from({ length: 60 * 60 }, (_, i) => rgb[(Math.floor(i / 60) * size + (i % 60)) * 3] / 65535);

  it('takes the grain out of the sky and keeps the star', () => {
    const out = prepare(noisy(), only({ method: 'native', strength: 1 }));
    expect(spread(out.planes[0].slice(0, 5000))).toBeLessThan(spread(noisy().planes[0].slice(0, 5000)) / 3);
    expect(out.planes[0][80 * size + 80]).toBeGreaterThan(0.8);
  });

  it('keeps the stretch it had, so the noise left is not turned back up', () => {
    const before = only(null), after = only({ method: 'native', strength: 1 });
    const grainy = corner(render(prepare(noisy(), before), before, null).rgb);
    const smooth = corner(render(prepare(noisy(), after), after, null).rgb);
    expect(spread(smooth)).toBeLessThan(spread(grainy) / 3);
    expect(smooth.sort((a, b) => a - b)[1800]).toBeCloseTo(0.12, 1);
  });

  it('leaves no dark specks in the sky or round a star, and keeps the star\'s glow and a dark spot on an object', () => {
    const at = (x: number, y: number) => y * size + x, noise = 0.0029;
    const image = noisy();
    const specks = [at(20, 20), at(21, 20), at(80, 87), at(73, 80)], spot = at(130, 130);
    for (const plane of image.planes) {
      for (let i = 0; i < plane.length; i++) {
        const x = i % size, y = Math.floor(i / size);
        // The slight slope every real sky has, a large star with a wide glow, a small one, and a bright object with a small dark spot.
        plane[i] = Math.min(1, plane[i] + 0.004 * (x / size - 0.5) + 0.8 * Math.exp(-((x - 40) ** 2 + (y - 110) ** 2) / 18) + 0.06 * Math.exp(-Math.hypot(x - 40, y - 110) / 6)
          + 0.3 * Math.exp(-((x - 80) ** 2 + (y - 80) ** 2) / 3) + (Math.hypot(x - 130, y - 130) < 22 ? 0.1 : 0));
      }
      for (const i of specks) plane[i] -= 8 * noise;
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) plane[spot + y * size + x] -= 0.05;
    }
    for (const sky of [0, 0.95]) {
      const out = prepare(image, only({ method: 'native', strength: 0.6, sky })).planes[1];
      for (const i of specks) expect(0.05 - out[i]).toBeLessThan(2.5 * noise);
      // The glow falls away steadily: filled with one level it would be a disk.
      const ring = (r: number) => (out[at(40 + r, 110)] + out[at(40 - r, 110)] + out[at(40, 110 + r)] + out[at(40, 110 - r)]) / 4;
      expect(ring(6) - ring(9)).toBeGreaterThan(0.005);
      expect(ring(9) - ring(13)).toBeGreaterThan(0.003);
      expect(0.15 - out[spot]).toBeGreaterThan(0.03);
    }
  });

  it('mixes in the picture a tool cleaned by the strength', () => {
    const flat = { width: size, height: size, planes: [0, 1, 2].map(() => new Float32Array(size * size).fill(0.05)) };
    const image = noisy();
    const out = prepare(image, only({ method: 'graxpert', strength: 0.5 }), flat);
    expect(out.planes[1][7]).toBeCloseTo((image.planes[1][7] + 0.05) / 2, 6);
  });
});

describe('processing tools', () => {
  const runs = () => path.join(path.dirname(process.env.GRAXPERT_PATH!), 'runs');
  const failing = () => path.join(path.dirname(process.env.GRAXPERT_PATH!), 'fail');
  const cropped: Recipe['crop'] = { left: 0.1, top: 0, right: 0, bottom: 0 };

  beforeEach(() => { fs.rmSync(runs(), { force: true }); fs.rmSync(failing(), { force: true }); });

  it('lists what it found', async () => {
    const res = await post('/tools/check', {});
    expect((await res.json()).data.tools[0]).toMatchObject({ id: 'graxpert', found: true, version: '4.0.0', source: 'environment' });
  });

  it('runs GraXpert once for a crop, with its own settings and without the graphics processor', async () => {
    const id = seed();
    const recipe = { ...autoRecipe(true, true, true), denoise: null, crop: cropped };
    await post(`/${id}/preview`, { recipe, size: 200 });
    await post(`/${id}/preview`, { recipe: { ...recipe, adjust: { brightness: 0.5, contrast: 0, saturation: 1 } }, size: 200 });
    const lines = fs.readFileSync(runs(), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('-gpu false -preferences_file');
  });

  it('runs GraXpert once for any denoise strength', async () => {
    const id = seed();
    const auto = autoRecipe(true, true, true);
    for (const strength of [0.5, 0.9]) {
      expect((await post(`/${id}/preview`, { recipe: { ...auto, background: null, denoise: { method: 'graxpert', strength } }, size: 200 })).status).toBe(200);
    }
    const lines = fs.readFileSync(runs(), 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('-cmd denoising');
  });

  it('answers that it is still working when GraXpert is slow, then gives the picture', async () => {
    const id = seed();
    const slow = path.join(path.dirname(process.env.GRAXPERT_PATH!), 'slow');
    fs.writeFileSync(slow, '');
    process.env.EDIT_PATIENCE_MS = '50';
    try {
      const body = { recipe: autoRecipe(true, true, true), size: 200 };
      const first = await post(`/${id}/preview`, body);
      expect(first.status).toBe(202);
      expect((await first.json()).data).toEqual({ working: true, tool: 'GraXpert' });
      await vi.waitFor(async () => expect((await post(`/${id}/preview`, body)).status).toBe(200), { timeout: 8000, interval: 250 });
    } finally {
      delete process.env.EDIT_PATIENCE_MS;
      fs.rmSync(slow);
    }
  }, 15_000);

  it('only opens a picture without starting GraXpert, and stops it when the page is left', async () => {
    const id = seed();
    const slow = path.join(path.dirname(process.env.GRAXPERT_PATH!), 'slow');
    const recipe = autoRecipe(true, true, true);
    const opened = await post(`/${id}/preview`, { recipe, size: 200, startTools: false });
    expect(opened.status).toBe(200);
    expect(opened.headers.get('x-nebulis-not-run')).toBe('GraXpert');
    expect(fs.existsSync(runs())).toBe(false);

    fs.writeFileSync(slow, '');
    process.env.EDIT_PATIENCE_MS = '300';
    try {
      expect((await post(`/${id}/preview`, { recipe, size: 200 })).status).toBe(202);
      // Another look at the same picture waits with it.
      expect((await post(`/${id}/preview`, { recipe, size: 200, startTools: false })).status).toBe(202);
      expect((await post(`/${id}/stop-tools`, {})).status).toBe(200);
      const after = await post(`/${id}/preview`, { recipe, size: 200, startTools: false });
      expect(after.headers.get('x-nebulis-not-run')).toBe('GraXpert');
      expect(fs.readFileSync(runs(), 'utf8').trim().split('\n')).toHaveLength(1);
    } finally {
      delete process.env.EDIT_PATIENCE_MS;
      fs.rmSync(slow);
    }
    // Asked for again, it runs to the end, and from then on opening shows its result.
    expect((await post(`/${id}/preview`, { recipe, size: 200 })).status).toBe(200);
    const again = await post(`/${id}/preview`, { recipe, size: 200, startTools: false });
    expect(again.status).toBe(200);
    expect(again.headers.get('x-nebulis-not-run')).toBeNull();
  }, 15_000);

  it('says so when GraXpert fails, and drops its files with the picture', async () => {
    const id = seed();
    fs.writeFileSync(failing(), '');
    const res = await post(`/${id}/preview`, { recipe: autoRecipe(true, true, true), size: 200 });
    expect(res.status).toBe(502);
    fs.rmSync(failing());
    expect((await post(`/${id}/preview`, { recipe: autoRecipe(true, true, true), size: 200 })).status).toBe(200);
    const dir = path.join(TEST_DATA_DIR, 'edits', id);
    expect(fs.readdirSync(dir).filter(n => n.startsWith('bg-'))).toHaveLength(1);
    deleteProcessedImage(id);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('saves only a path that is the program it claims to be, outside the Nebulis folders', () => {
    const inData = path.join(TEST_DATA_DIR, 'GraXpert');
    fs.writeFileSync(inData, '');
    const other = path.join(path.dirname(process.env.GRAXPERT_PATH!), 'starnet2');
    fs.writeFileSync(other, '');
    expect(() => checkToolPath('graxpert', 'GraXpert')).toThrow('full path');
    expect(() => checkToolPath('graxpert', '/bin/sh')).toThrow('named like');
    expect(() => checkToolPath('graxpert', other)).toThrow('named like');
    expect(() => checkToolPath('graxpert', inData)).toThrow('inside');
    expect(checkToolPath('starnet', other)).toBe(other);
    expect(() => checkToolPath('graxpert', '\\\\host\\share\\GraXpert.exe')).toThrow('network share');
    expect(() => checkToolPath('graxpert', '//host/share/GraXpert')).toThrow('network share');

    const bin = fs.mkdtempSync(path.join(path.dirname(other), 'bin-'));
    const at = (name: string) => { const file = path.join(bin, name); fs.writeFileSync(file, ''); return file; };
    for (const name of ['GraXpert-linux', 'GraXpert-win64.exe', 'GraXpert-4.0.0-x86_64.AppImage']) {
      expect(checkToolPath('graxpert', at(name))).toBe(path.join(bin, name));
    }
    expect(() => checkToolPath('graxpert', at('graxpert-m31.jpg'))).toThrow('named like');

    db.prepare("INSERT INTO librarySources (id, label, rootPath, createdAt) VALUES ('tool-test', 't', ?, '2026-01-01')").run(bin);
    expect(() => checkToolPath('graxpert', path.join(bin, 'GraXpert-linux'))).toThrow('inside');
    db.prepare("DELETE FROM librarySources WHERE id = 'tool-test'").run();

    // A drive added to a telescope as a second connection lives only in the transports table.
    db.prepare("INSERT INTO telescopeProfiles (id, name, createdAt) VALUES ('tool-scope', 't', '2026-01-01')").run();
    db.prepare("INSERT INTO telescopeTransports (id, profileId, kind, localPath, createdAt) VALUES ('tool-usb', 'tool-scope', 'local', ?, '2026-01-01')").run(bin);
    expect(() => checkToolPath('graxpert', path.join(bin, 'GraXpert-linux'))).toThrow('inside');
    // The same folder spelled in other letters, where the file system allows it.
    const respelled = path.join(bin.toUpperCase(), 'GraXpert-linux');
    if (fs.existsSync(respelled)) expect(() => checkToolPath('graxpert', respelled)).toThrow('inside');
    db.prepare("DELETE FROM telescopeProfiles WHERE id = 'tool-scope'").run();
  });
});

describe('image edit routes', () => {
  it('opens a picture with Auto, then remembers the saved recipe', async () => {
    const id = seed();
    const first = (await (await fetch(`${baseUrl}/${id}`)).json()).data;
    // M42 is a bright nebula, and Auto stretches it as one.
    expect(first).toMatchObject({ objectId: 'M42', width: 120, height: 80, color: true, linear: true, graxpert: true, profile: 'brightNebula', autoRecipe: withOwnStarStretch(autoRecipe(true, true, true, null, 'brightNebula', getById('M42')?.typeCode ?? null), first.starnet, 'brightNebula') });
    // It opens with the stretch only: background, color, sharpen and denoise are slow, and Auto turns them on, as it does local contrast.
    expect(first.autoRecipe.sharpen).toEqual({ objects: 0.5, stars: 0.5 });
    // A picture that is already stretched is not deconvolved.
    expect(autoRecipe(false, true, false).sharpen).toBeNull();
    const auto = autoRecipe(true, true, true, null, 'brightNebula', getById('M42')?.typeCode ?? null);
    expect(first.recipe).toEqual({ ...auto, background: null, color: null, sharpen: null, denoise: null, stretch: { ...auto.stretch, linked: false, coreProtect: 0, coreDetail: 0 }, adjust: { ...auto.adjust, localContrast: 0, starColor: 0, gasColor: 0 } });

    const recipe = { ...autoRecipe(true, true, false), adjust: { brightness: 0.2, contrast: 0, saturation: 1.4, localContrast: 0, veil: 0, skyCut: 0, skyDark: 0, starColor: 0, gasColor: 0 } };
    expect((await post(`/${id}`, { recipe }, 'PUT')).status).toBe(200);
    expect((await (await fetch(`${baseUrl}/${id}`)).json()).data.recipe).toEqual(recipe);
  });

  it('crops one of its own stacks to the area most frames reached, either way up', async () => {
    for (const [order, top, bottom] of [['TOP-DOWN', 0.05, 0.1], ['BOTTOM-UP', 0.1, 0.05]] as const) {
      const id = seed(`${order}.fit`, fitsFile(120, 80, 3, sky, [['ROWORDER', `'${order}'`]]));
      const report = JSON.stringify({ width: 120, height: 80, coverage: { x: 12, y: 4, width: 108, height: 68 }, calibration: { dark: 'used', flat: 'missing', bias: 'used' } });
      db.prepare(`INSERT OR REPLACE INTO stackRuns (id, objectId, specId, nights, rejection, state, report, processedId, createdAt)
        VALUES (?, 'M42', 's', '[]', 'auto', 'done', ?, ?, '2026-12-09')`).run(order, report, id);
      const { autoRecipe: auto, recipe } = (await (await fetch(`${baseUrl}/${id}`)).json()).data;
      expect(auto.crop).toEqual({ left: 0.1, top, right: 0, bottom });
      expect(recipe.crop).toEqual(auto.crop);
      expect((await (await fetch(`${baseUrl}/${id}`)).json()).data.stack.missing).toEqual(['flat']);
    }
  });

  it('says what a telescope stack holds, from its name, and nothing for a name that does not say', async () => {
    const named = seed('Stacked_351_M42_10.0s_LP_20261221-210530.fit');
    expect((await (await fetch(`${baseUrl}/${named}`)).json()).data.capture).toEqual({ integrationSec: 3510, frames: 351, filter: 'LP' });
    const plain = seed('M42 stack.fit');
    expect((await (await fetch(`${baseUrl}/${plain}`)).json()).data.capture).toBeNull();
  });

  it('takes a telescope stack as unstretched under a bright sky, and still guesses for every other picture', async () => {
    const bright = fitsFile(120, 80, 3, (x, y, p) => (x === 10 && y === 10 ? 60_000 : 16_000 - p * 3_000 + ((x * 7 + y * 13) % 50) * 4 - (x === 0 ? 9_000 : 0)));
    const linear = async (id: string) => (await (await fetch(`${baseUrl}/${id}`)).json()).data.linear;
    // An uploaded picture may have been stretched somewhere else and kept the telescope's name.
    expect(await linear(seed('Stacked_35_M42_20.0s_IRCUT_20260901-211140.fit', bright))).toBe(false);
    const night = (fileName: string) => {
      fs.writeFileSync(path.join(LIBRARY_DIR, 'M42', fileName), bright);
      recordLibraryFile({ objectId: 'M42', folderName: 'M42', sessionFolder: null, fileName });
      return linear(idForLibraryFile(`M42/${fileName}`));
    };
    expect(await night('stacked-16_C 2025 R3 PANSTARRS_30s60_Astro_20260416-062200347.fits')).toBe(true);
    expect(await night('Stacked_35_Sh2-155_20.0s_IRCUT_20260901-211140.fit')).toBe(true);
    expect(await night('my stretched M42.fit')).toBe(false);
  });

  it.each([
    ['Stacked_35_Sh2-155_20.0s_IRCUT_20260901-211140.fit', true],
    ['Stacked_210_mosaic_NGC 6992_10.0s_LP_20260704-231122.fit', true],
    ['DSO_Stacked_1318_M 81_30.0s_20250323_060820.fit', true],
    ['DSO_Stacked_1387_IC 5070_mosaic_20.0s_20250715_133040.fit', true],
    ['stacked-16_C 27_Duo-Band_20250719-160706341.fits', true],
    ['stacked-16_IC 1396_60s60_Duo-Band_20260705-232644420.fits', true],
    ['DWARF_M31_2026-04-15_06-38-16_stacked-16.fits', true],
    ['DWARF3_M31_2026-04-15_06-38-16.fits', true],
    // The Sun and the Moon fill the frame, so the sky test is the better judge of them.
    ['Stacked_100_Lunar_1.0ms_IRCUT_20260901-211140.fit', false],
    ['2025-10-02-202949-Lunar.fit', false],
    ['Stacked_35_Sh2-155_20.0s_IRCUT_20260901-211140 stretched.fit', false],
    ['M42 stack.fit', false],
  ])('knows a telescope stack by its name: %s', (name, expected) => {
    expect(isTelescopeStack(name)).toBe(expected);
  });

  it('draws a JPEG preview', async () => {
    const id = seed();
    const res = await post(`/${id}/preview`, { recipe: autoRecipe(true, true, false), size: 200 });
    expect(res.headers.get('content-type')).toContain('image/jpeg');
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([120, 80]);
  });

  it('draws one part of the picture, in shares of what the crop keeps', async () => {
    const id = seed();
    const recipe = { ...autoRecipe(true, true, false), crop: { left: 0.5, top: 0, right: 0, bottom: 0 } };
    const res = await post(`/${id}/preview`, { recipe, size: 200, region: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 } });
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect([meta.width, meta.height]).toEqual([30, 40]);
  });

  it('draws a small picture for each step', async () => {
    const id = seed();
    const res = await post(`/${id}/stages`, { recipe: autoRecipe(true, true, false) });
    const thumbs = (await res.json()).data as Record<string, string>;
    expect(Object.keys(thumbs)).toEqual(['crop', 'background', 'color', 'sharpen', 'denoise', 'stars', 'stretch', 'adjust']);
    expect(Object.values(thumbs).every(url => url.startsWith('data:image/jpeg;base64,'))).toBe(true);
  });

  it('keeps a sharpen setting through the schema and renders a preview with it', async () => {
    const id = seed();
    const base = { ...autoRecipe(true, true, false), background: null, color: null, denoise: null };
    expect(RecipeSchema.parse({ ...base, sharpen: { objects: 0.4, stars: 0 } }).sharpen).toEqual({ objects: 0.4, stars: 0 });
    expect(RecipeSchema.parse({ ...base, sharpen: undefined }).sharpen).toBeNull();
    expect(await previewJpeg(id, { ...base, sharpen: { objects: 0.4, stars: 0.8 } }, 120)).toBeTruthy();
  });

  it('draws a different preview when only the star reduction changes', async () => {
    const id = seed();
    const base = { ...autoRecipe(true, true, false), background: null, color: null, denoise: null };
    const draw = async (recipe: Recipe) => {
      const drawn = await previewJpeg(id, recipe, 120);
      if (!drawn || !('jpeg' in drawn)) throw new Error('not drawn');
      return drawn.jpeg;
    };
    const plain = await draw(base);
    expect(plain.equals(await draw({ ...base, stars: { reduce: 1, method: 'native', putBack: null } }))).toBe(false);
  });

  it('keeps its worker while there is work, however many requests came before', async () => {
    const id = seed();
    const draw = (size: number) => previewJpeg(id, autoRecipe(true, true, false), size);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      // Two at once used to leave a timer behind that ended the worker a minute later, busy or not.
      await Promise.all([draw(200), draw(201)]);
      vi.advanceTimersByTime(59_000);
      const later = draw(202);
      vi.advanceTimersByTime(2_000);
      await expect(later).resolves.toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([['jpeg', 'jpg', 'uchar'], ['png', 'png', 'uchar'], ['tiff', 'tif', 'ushort']] as const)('exports a %s under the same nights and leaves the source alone', async (format, ext, depth) => {
    const id = seed();
    const source = path.join(LIBRARY_DIR, 'M42', 'processed', 'M42 stack.fit');
    const before = fs.readFileSync(source);
    const res = await post(`/${id}/export`, { recipe: autoRecipe(true, true, false), format });
    expect(res.status).toBe(200);
    const saved = (await res.json()).data;
    expect(saved).toMatchObject({ originalName: `M42 stack edit.${ext}`, date: '2026-12-09', runDates: ['2026-12-07', '2026-12-09'] });
    const meta = await sharp(path.join(LIBRARY_DIR, saved.path)).metadata();
    expect([meta.width, meta.height, meta.depth]).toEqual([120, 80, depth]);
    expect(fs.readFileSync(source).equals(before)).toBe(true);
    expect(getAllProcessedImagesForObject('M42')).toHaveLength(2);
  });

  it('refuses a picture that is not FITS, one that is gone, a bad recipe and a non-admin', async () => {
    const jpg = seed('done.jpg', Buffer.from('x'));
    expect((await fetch(`${baseUrl}/${jpg}`)).status).toBe(422);
    expect((await fetch(`${baseUrl}/proc_nothing`)).status).toBe(404);
    const id = seed();
    expect((await post(`/${id}/export`, { recipe: { ...autoRecipe(true, true, false), crop: { left: 0.9, top: 0, right: 0.07, bottom: 0 } }, format: 'jpeg' })).status).toBe(422);
    role = 'viewer';
    expect((await fetch(`${baseUrl}/${id}`)).status).toBe(403);
  });
});
