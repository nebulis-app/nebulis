import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import fs from 'fs';
import path from 'path';
import type { AddressInfo } from 'net';
import express from 'express';

/**
 * Reviewing frames by setting over several nights, as a stacking program groups them (#189): one list for all the
 * gain-80 frames of an object, whatever night they come from, and another for the gain-200 ones.
 */

const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-frame-sets-'));
  const data = _path.join(root, 'data');
  const library = _path.join(root, 'library');
  _fs.mkdirSync(data, { recursive: true });
  _fs.mkdirSync(library, { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = library;
  return { data, library };
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import db from '../../server/lib/db';
import { FRAME_METRICS_VERSION, measureSyntheticGrid } from '../../server/lib/frameAnalysis/measure';
import { bumpFrameAnalysisCache, buildFrameSetReport, buildFrameSets } from '../../server/lib/frameAnalysis/service';

let server: http.Server;
let baseUrl: string;

const NIGHTS = ['2026-11-20', '2026-11-21'];
// SeeStar keeps sub-frames flat in the object folder; the night comes from the stamp in the name.
const frame = (stamp: string) => `M42/Light_M 42_10.0s_IRCUT_${stamp}.fit`;
const FRAMES: Array<{ rel: string; gain: number }> = [
  { rel: frame('20261120-210000'), gain: 80 },
  { rel: frame('20261120-210010'), gain: 80 },
  { rel: frame('20261120-220000'), gain: 200 },
  { rel: frame('20261121-210000'), gain: 80 },
  { rel: frame('20261121-210010'), gain: 80 },
];

/** A measurement the store accepts, from a small synthetic star field, with the header's gain. */
function metricsWithGain(gain: number) {
  const w = 160, h = 120;
  const data = new Float32Array(w * h).fill(1000);
  for (let k = 0; k < 30; k++) {
    const cx = 10 + (k * 37) % (w - 20), cy = 10 + (k * 53) % (h - 20);
    for (let y = cy - 4; y <= cy + 4; y++) for (let x = cx - 4; x <= cx + 4; x++) {
      data[y * w + x] += 2000 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / 4);
    }
  }
  return {
    ...measureSyntheticGrid(data, w, h),
    sensor: { exposureSec: 10, electronsPerAdu: null, gain, offset: null, temperatureC: null, aduStep: 1, binning: 1 },
  };
}

const abs = (rel: string) => path.join(TEST_DIRS.library, rel);

beforeAll(async () => {
  db.prepare('INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 0, ?)')
    .run('M42', 'M42', new Date().toISOString());
  for (const { rel, gain } of FRAMES) {
    fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
    fs.writeFileSync(abs(rel), 'fits-bytes');
    const st = fs.statSync(abs(rel));
    db.prepare('INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, ?, ?, ?, ?, ?)')
      .run(rel, st.size, Math.round(st.mtimeMs), FRAME_METRICS_VERSION, JSON.stringify(metricsWithGain(gain)), new Date().toISOString());
  }
  bumpFrameAnalysisCache();

  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userRole = 'admin'; next(); });
  app.use('/', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(path.dirname(TEST_DIRS.data), { recursive: true, force: true });
});

describe('buildFrameSets', () => {
  it('groups the frames by setting across nights, largest first, gain apart', () => {
    const sets = buildFrameSets(['M42'], NIGHTS);
    expect(sets.map(s => [s.gain, s.frames.length, s.nights])).toEqual([
      [80, 4, NIGHTS],
      [200, 1, ['2026-11-20']],
    ]);
    expect(sets[0].exposure).toBe('10.0s');
    expect(sets[0].key).toContain('gain:80');
    // Each frame keeps its decision and grade, as the night list has them.
    expect(sets[0].frames.every(f => 'review' in f && 'verdict' in f)).toBe(true);
  });

  it('only reads the nights asked', () => {
    const sets = buildFrameSets(['M42'], ['2026-11-21']);
    expect(sets.map(s => [s.gain, s.frames.length])).toEqual([[80, 2]]);
  });
});

describe('buildFrameSetReport', () => {
  it('lists one setting over every night in capture order, each frame with its night', () => {
    const key = buildFrameSets(['M42'], NIGHTS)[0].key;
    const report = buildFrameSetReport(['M42'], NIGHTS, key);
    expect(report.frames.map(f => [f.night, f.name])).toEqual([
      ['2026-11-20', path.basename(FRAMES[0].rel)],
      ['2026-11-20', path.basename(FRAMES[1].rel)],
      ['2026-11-21', path.basename(FRAMES[3].rel)],
      ['2026-11-21', path.basename(FRAMES[4].rel)],
    ]);
    expect(report.nights).toEqual(NIGHTS);
    expect(report.total).toBe(4);
    expect(report.frames.every(f => f.verdict !== null && f.comparisonSet === key)).toBe(true);
  });

  it('is empty for a key no frame has', () => {
    expect(buildFrameSetReport(['M42'], NIGHTS, 'nothing|like|this').frames).toEqual([]);
  });
});

describe('the set routes', () => {
  const get = (route: string, query: string) => fetch(`${baseUrl}/objects/M42/frame-analysis/${route}${query}`);

  it('answers the settings, and one setting with the queue counts', async () => {
    const sets = await (await get('sets', `?dates=${NIGHTS.join(',')}`)).json();
    expect(sets.data.sets).toHaveLength(2);
    const key = sets.data.sets[0].key as string;
    const res = await get('set', `?dates=${NIGHTS.join(',')}&key=${encodeURIComponent(key)}`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.data.frames).toHaveLength(4);
    expect(body.data.pending).toBe(0);
    expect(body.data.failures).toEqual({});
  });

  it('refuses bad nights and a missing or oversized key', async () => {
    expect((await get('sets', '')).status).toBe(400);
    expect((await get('sets', '?dates=yesterday')).status).toBe(400);
    expect((await get('set', `?dates=${NIGHTS[0]}`)).status).toBe(400);
    expect((await get('set', `?dates=${NIGHTS[0]}&key=${'x'.repeat(501)}`)).status).toBe(400);
    expect((await get('set', '?key=abc')).status).toBe(400);
  });
});
