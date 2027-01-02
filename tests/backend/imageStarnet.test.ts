import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import http from 'http';
import path from 'path';
import type { AddressInfo } from 'net';
import express from 'express';

// Isolated DATA_DIR, and a stand-in for StarNet: it copies its input to its output, so it takes no stars away. `positional`
// beside it makes it take only the two files in order (StarNet++), `fail` makes it fail, `slow` makes it take a second, and every run's arguments go to `runs`.
const { TEST_DATA_DIR, TOOLS } = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(root, 'nebulis-starnet-test-'));
  process.env.DATA_DIR = dir;
  process.env.EDIT_PATIENCE_MS = '20000';
  const tools = _fs.mkdtempSync(_path.join(root, 'nebulis-fake-starnet-'));
  const fake = _path.join(tools, 'starnet2');
  _fs.writeFileSync(fake, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "starnet2  version: 9.9.9"; exit 0; fi
echo "$@" >> "${tools}/runs"
if [ -f "${tools}/slow" ]; then sleep 1; fi
if [ -f "${tools}/fail" ]; then echo "model did not load" >&2; exit 1; fi
if [ -f "${tools}/positional" ]; then
  [ "$1" = "-i" ] && { echo "unknown option -i" >&2; exit 2; }
  cp "$1" "$2"; exit 0
fi
[ "$1" = "-i" ] || { echo "use -i and -o" >&2; exit 2; }
cp "$2" "$4"
`, { mode: 0o755 });
  process.env.STARNET_PATH = fake;
  return { TEST_DATA_DIR: dir, TOOLS: tools };
});

// No GraXpert, whatever this computer has installed.
vi.mock('../../server/lib/imageEdit/tools', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/imageEdit/tools')>();
  return {
    ...real,
    toolStatus: async (tool: Parameters<typeof real.toolStatus>[0]) => {
      const status = await real.toolStatus(tool);
      return tool === 'graxpert' ? { ...status, found: false, path: null } : status;
    },
  };
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { stmts } from '../../server/lib/library/objects';
import { resetLibraryData } from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { imageEditsRouter } from '../../server/routes/imageEdits';
import { addProcessedImage } from '../../server/lib/library/processed';
import { createProcessingRun } from '../../server/lib/library/processingRuns';
import { withOwnStarStretch, autoRecipe } from '../../server/lib/imageEdit/service';
import { midFor, starLayer, stretchedForStarnet, withStarLayer } from '../../server/lib/imageEdit/starnetStretch';
import { mtf, type LinearImage } from '../../server/lib/imageEdit/pipeline';

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userId = 'u'; req.userRole = 'admin' as typeof req.userRole; next(); });
  app.use('/', imageEditsRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  fs.rmSync(TOOLS, { recursive: true, force: true });
});
beforeEach(() => {
  resetLibraryData();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  for (const name of ['runs', 'fail', 'positional', 'slow']) fs.rmSync(path.join(TOOLS, name), { force: true });
});

const W = 96, H = 64;
const sky = (x: number, y: number, p: number) => 600 + p * 200 + ((x * 7 + y * 13) % 50) * 4 + 40_000 * Math.exp(-((x - 30) ** 2 + (y - 30) ** 2) / 4);

function fitsFile(value: (x: number, y: number, p: number) => number): Buffer {
  const card = (k: string, v: string) => `${k.padEnd(8)}= ${v.padStart(20)}`.padEnd(80);
  const header = [card('SIMPLE', 'T'), card('BITPIX', '-32'), card('NAXIS', '3'), card('NAXIS1', String(W)), card('NAXIS2', String(H)), card('NAXIS3', '3'), 'END'.padEnd(80)].join('');
  const data = Buffer.alloc(Math.ceil((W * H * 3 * 4) / 2880) * 2880);
  for (let p = 0; p < 3; p++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.writeFloatBE(value(x, y, p), ((p * H + y) * W + x) * 4);
  return Buffer.concat([Buffer.from(header.padEnd(2880), 'ascii'), data]);
}

function seed(): string {
  stmts.upsertObject.run('M42', 'M42', 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  fs.mkdirSync(path.join(LIBRARY_DIR, 'M42'), { recursive: true });
  const temp = path.join(TEST_DATA_DIR, 'upload.tmp');
  fs.writeFileSync(temp, fitsFile(sky));
  const run = createProcessingRun('M42', ['2026-12-07'], '', '', 'Nebulis');
  return addProcessedImage('M42', '2026-12-07', temp, 'a.fit', 'application/fits', '', '', run.id).id;
}

/** The preview's JPEG, asking again while StarNet is at work. */
async function preview(id: string, recipe: unknown): Promise<{ status: number; body: Buffer | string }> {
  for (let i = 0; i < 60; i++) {
    const res = await fetch(`${baseUrl}/${id}/preview`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ recipe, size: 200 }) });
    if (res.status === 202) { await new Promise(r => setTimeout(r, 200)); continue; }
    return { status: res.status, body: res.headers.get('content-type')?.includes('jpeg') ? Buffer.from(await res.arrayBuffer()) : await res.text() };
  }
  throw new Error('StarNet never finished');
}

const base = () => ({ ...autoRecipe(true, true, false), background: null, denoise: null });

describe('Auto with StarNet', () => {
  it('stretches the stars on their own, except on a star cluster or with no StarNet', () => {
    const auto = autoRecipe(true, true, false);
    expect(withOwnStarStretch(auto, true, 'standard').stars).toEqual({ reduce: 0, method: 'starnet', putBack: 0.7 });
    expect(withOwnStarStretch(auto, true, 'cluster').stars).toBeNull();
    expect(withOwnStarStretch(auto, false, 'standard').stars).toBeNull();
  });

  it('is what the edit view offers, while the picture still opens without it', async () => {
    const id = seed();
    const view = (await (await fetch(`${baseUrl}/${id}`)).json()).data;
    expect(view.autoRecipe.stars).toEqual({ reduce: 0, method: 'starnet', putBack: 0.7 });
    expect(view.vividRecipe.stars).toEqual({ reduce: 0, method: 'starnet', putBack: 0.7 });
    expect(view.recipe.stars).toBeNull();
  });
});

describe('the stretch StarNet is given', () => {
  const image = (): LinearImage => ({
    width: 40, height: 30,
    planes: [0, 1, 2].map(p => Float32Array.from({ length: 1200 }, (_, i) => 0.02 + p * 0.005 + ((i * 7) % 13) / 4000 + (i === 615 ? 0.6 : 0))),
  });

  it('finds the balance that puts a value where it is asked', () => {
    expect(mtf(0.01, midFor(0.01, 0.25))).toBeCloseTo(0.25, 6);
  });

  it('pads a small picture to StarNet\'s window by mirroring it', () => {
    const { data, meta } = stretchedForStarnet(image());
    expect([meta.width, meta.height, meta.paddedWidth, meta.paddedHeight]).toEqual([40, 30, 512, 512]);
    expect(data).toHaveLength(512 * 512 * 3);
    // Column 40 mirrors column 39, row 30 mirrors row 29.
    expect(data[(5 * 512 + 40) * 3]).toBe(data[(5 * 512 + 39) * 3]);
    expect(data[(30 * 512 + 5) * 3]).toBe(data[(29 * 512 + 5) * 3]);
  });

  it('puts the sky low but clear of black, the same curve for every color', () => {
    const { data, meta } = stretchedForStarnet(image());
    expect(meta.channels).toBe(3);
    const greens = Array.from({ length: 1200 }, (_, i) => data[(Math.floor(i / 40) * meta.paddedWidth + (i % 40)) * 3 + 1] / 65535).sort((a, b) => a - b);
    expect(greens[600]).toBeGreaterThan(0.1);
    expect(greens[600]).toBeLessThan(0.4);
  });

  it('gives back, in linear values, just what StarNet took away', () => {
    const { data, meta } = stretchedForStarnet(image());
    // The star is at x 15, y 15 of the 40-wide picture; in the padded TIFF a row is the window wide.
    const at = (x: number, y: number) => y * meta.paddedWidth + x;
    const starless = Uint16Array.from(data);
    for (let c = 0; c < 3; c++) starless[at(15, 15) * 3 + c] = data[at(14, 15) * 3 + c];
    const layer = starLayer(data, starless, 3, meta);
    expect(layer.planes[0][615]).toBeGreaterThan(0.5);
    expect(layer.planes[0][100]).toBe(0);
    // A gray answer to a color picture counts as the average of its colors.
    const gray = Uint16Array.from({ length: data.length / 3 }, (_, i) => Math.round((data[i * 3] + data[i * 3 + 1] + data[i * 3 + 2]) / 3));
    expect(starLayer(data, gray, 1, meta).planes).toHaveLength(3);
    expect(() => starLayer(data, new Uint16Array(10), 3, meta)).toThrow();
  });

  it('takes the layer off only when it fits the picture', () => {
    const picture = image();
    const layer = { width: 40, height: 30, planes: [0, 1, 2].map(() => new Float32Array(1200).fill(0.01)) };
    expect(withStarLayer(picture, layer, 1)?.planes[0][0]).toBeCloseTo(picture.planes[0][0] - 0.01, 6);
    expect(withStarLayer(picture, { ...layer, width: 20 }, 1)).toBeNull();
  });
});

describe('Reduce stars with StarNet', () => {
  it('runs the program with -i and -o, from its own folder, and uses its answer', async () => {
    const id = seed();
    const none = await preview(id, base());
    const starnet = await preview(id, { ...base(), stars: { reduce: 1, method: 'starnet' } });
    const builtIn = await preview(id, { ...base(), stars: { reduce: 1, method: 'native' } });
    expect(starnet.status).toBe(200);
    expect(fs.readFileSync(path.join(TOOLS, 'runs'), 'utf8')).toMatch(/^-i \S+input\.tif -o \S+starless\.tif$/m);
    // The stand-in takes nothing away, so its picture is the one with no reduction, and not the built-in one.
    expect((starnet.body as Buffer).equals(none.body as Buffer)).toBe(true);
    expect((builtIn.body as Buffer).equals(none.body as Buffer)).toBe(false);
  });

  it('does not run StarNet again when only the amount changes', async () => {
    const id = seed();
    await preview(id, { ...base(), stars: { reduce: 1, method: 'starnet' } });
    await preview(id, { ...base(), stars: { reduce: 0.4, method: 'starnet' } });
    expect(fs.readFileSync(path.join(TOOLS, 'runs'), 'utf8').trim().split('\n')).toHaveLength(1);
  });

  it('falls back to the two files in order for StarNet++', async () => {
    fs.writeFileSync(path.join(TOOLS, 'positional'), '');
    const id = seed();
    expect((await preview(id, { ...base(), stars: { reduce: 1, method: 'starnet' } })).status).toBe(200);
    const runs = fs.readFileSync(path.join(TOOLS, 'runs'), 'utf8').trim().split('\n');
    expect(runs).toHaveLength(2);
    expect(runs[1]).toMatch(/^\S+input\.tif \S+starless\.tif$/);
  });

  it('says so when StarNet fails', async () => {
    fs.writeFileSync(path.join(TOOLS, 'fail'), '');
    const id = seed();
    const answer = await preview(id, { ...base(), stars: { reduce: 1, method: 'starnet' } });
    expect(answer.status).toBe(502);
    expect(String(answer.body)).toContain('StarNet could not remove the stars');
  });

  it('names StarNet, not GraXpert, while it is still at work', async () => {
    fs.writeFileSync(path.join(TOOLS, 'slow'), '');
    process.env.EDIT_PATIENCE_MS = '50';
    try {
      const id = seed();
      const res = await fetch(`${baseUrl}/${id}/preview`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipe: { ...base(), stars: { reduce: 1, method: 'starnet' } }, size: 200 }),
      });
      expect(res.status).toBe(202);
      expect((await res.json()).data).toEqual({ working: true, tool: 'StarNet' });
    } finally {
      process.env.EDIT_PATIENCE_MS = '20000';
    }
  });

  it('tells the page StarNet is set up', async () => {
    const id = seed();
    expect((await (await fetch(`${baseUrl}/${id}`)).json()).data.starnet).toBe(true);
  });
});
