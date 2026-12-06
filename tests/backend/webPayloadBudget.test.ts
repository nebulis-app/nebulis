/**
 * The first-visit payload budget (scripts/check-web-payload.mjs).
 *
 * The 2026-12-06 audit found 1.00 MiB of gzip in the files index.html names,
 * most of it translations for languages nobody had chosen, and no test noticed
 * because nothing measured it. This pins the measurement itself: which files
 * count, that they are counted once, and that the budget compares gzip and not
 * raw bytes.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_BUDGET_MIB,
  budgetResult,
  initialPayloadFiles,
  measurePayload,
} from '../../scripts/check-web-payload.mjs';

let distDir: string;
let entry: string;
let stylesheet: string;

beforeAll(() => {
  distDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-payload-'));
  fs.mkdirSync(path.join(distDir, 'assets'));
  entry = path.join(distDir, 'assets', 'index-abc123.js');
  stylesheet = path.join(distDir, 'assets', 'index-abc123.css');
  fs.writeFileSync(entry, 'export const a = 1;\n'.repeat(500));
  fs.writeFileSync(stylesheet, '.a{color:red}\n'.repeat(500));
  // A chunk named twice (entry and preload) and an unrelated public file.
  fs.writeFileSync(path.join(distDir, 'favicon.svg'), '<svg/>');
  fs.writeFileSync(path.join(distDir, 'index.html'), [
    '<link rel="icon" href="/favicon.svg">',
    '<script type="module" src="/assets/index-abc123.js"></script>',
    '<link rel="modulepreload" href="/assets/index-abc123.js">',
    '<link rel="stylesheet" href="/assets/index-abc123.css">',
  ].join('\n'));
});

afterAll(() => { fs.rmSync(distDir, { recursive: true, force: true }); });

describe('first-visit payload', () => {
  it('counts only the files index.html names, once each', () => {
    const files = initialPayloadFiles(distDir);
    expect(files).toHaveLength(2);
    expect(files).toContain(entry);
    expect(files).toContain(stylesheet);
  });

  it('measures gzip, which is what the server sends', () => {
    const result = measurePayload([entry, stylesheet]);
    expect(result.raw).toBe(fs.readFileSync(entry).length + fs.readFileSync(stylesheet).length);
    expect(result.gzip).toBeLessThan(result.raw);
    expect(result.files.map(f => f.file)).toEqual([entry, stylesheet]);
  });

  it('is over budget only when gzip passes it', () => {
    const result = measurePayload([entry]);
    expect(budgetResult(result, result.gzip).ok).toBe(true);
    expect(budgetResult(result, result.gzip - 1)).toMatchObject({ ok: false, over: 1 });
    expect(budgetResult(result, 0).over).toBe(result.gzip);
  });

  it('ships a budget with room for the current build', () => {
    expect(DEFAULT_BUDGET_MIB).toBe(0.5);
  });
});
