import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-linkedscope-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { ensureLibraryDir } from '../../server/lib/library/objects';
import { commitSource, rescanSource, updateSource, getLibrarySource } from '../../server/lib/library/librarySources';
import { reassignSessionTelescope, reassignAllSessionsTelescope } from '../../server/lib/library/observations';
import { createProfile } from '../../server/lib/telescopes';
import { addOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';

const SETTINGS = { importJpg: true, importFits: true, importSubFrames: true };
const roots: string[] = [];
const scope = createProfile({ name: 'DWARF 3', kind: 'dwarf3' });
const other = createProfile({ name: 'Seestar', kind: 'seestar-s50' });
const reducer = addOpticalConfig(scope.id, { name: 'Reducer', focalLengthMm: 100, sensorWidthMm: 11, sensorHeightMm: 6, pixelSizeUm: 2 });

afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in tests')));
  for (const t of ['libraryObjects', 'libraryFiles', 'librarySources', 'librarySessions']) db.prepare(`DELETE FROM ${t}`).run();
  ensureLibraryDir();
});

const NIGHT_1 = 'Stacked_60_M 31_10.0s_IRCUT_20260101-200000.jpg';
const NIGHT_2 = 'Stacked_60_M 31_10.0s_IRCUT_20260105-200000.jpg';

function write(root: string, name: string, body: string): void {
  const abs = path.join(root, 'M 31', name);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body);
}

function tree(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-scope-source-'));
  roots.push(root);
  write(root, NIGHT_1, 'a'.repeat(50));
  return root;
}

const link = (root: string, extra: { telescopeId?: string | null; opticalConfigId?: string | null } = {}) =>
  commitSource(root, SETTINGS, { label: 'x', ...extra });

const sessions = () => db.prepare<[], { date: string; telescopeId: string | null; opticalConfigId: string | null }>(
  'SELECT date, telescopeId, opticalConfigId FROM librarySessions ORDER BY date').all();
const fileScopes = () => db.prepare<[], { telescopeId: string | null }>(
  'SELECT telescopeId FROM libraryFiles ORDER BY fileName').all().map(r => r.telescopeId);
const primary = () => db.prepare<[], { primaryTelescopeId: string | null }>(
  'SELECT primaryTelescopeId FROM libraryObjects').get()?.primaryTelescopeId ?? null;

describe('a linked folder with a telescope', () => {
  it('tags files, nights and the object when linked', async () => {
    const { sourceId } = await link(tree(), { telescopeId: scope.id, opticalConfigId: reducer.id });
    expect(getLibrarySource(sourceId)).toMatchObject({ telescopeId: scope.id, opticalConfigId: reducer.id });
    expect(fileScopes()).toEqual([scope.id]);
    expect(sessions()).toEqual([{ date: '2026-01-01', telescopeId: scope.id, opticalConfigId: reducer.id }]);
    expect(primary()).toBe(scope.id);
  });

  it('leaves everything untagged when none is picked', async () => {
    await link(tree());
    expect(fileScopes()).toEqual([null]);
    expect(sessions()[0].telescopeId).toBeNull();
  });

  it('tags nights a rescan finds', async () => {
    const root = tree();
    const { sourceId } = await link(root, { telescopeId: scope.id });
    write(root, NIGHT_2, 'b'.repeat(60));
    await rescanSource(sourceId, SETTINGS);
    expect(fileScopes()).toEqual([scope.id, scope.id]);
    expect(sessions().map(s => s.telescopeId)).toEqual([scope.id, scope.id]);
  });

  it('keeps a hand correction when the file changes on disk', async () => {
    const root = tree();
    const { sourceId } = await link(root, { telescopeId: scope.id });
    reassignSessionTelescope('M31', '2026-01-01', other.id);
    write(root, NIGHT_1, 'a'.repeat(70));
    await rescanSource(sourceId, SETTINGS);
    expect(fileScopes()).toEqual([other.id]);
    expect(sessions()[0].telescopeId).toBe(other.id);
  });
});

describe('changing a linked folder\'s telescope', () => {
  it('tags a folder that was linked without one', async () => {
    const { sourceId } = await link(tree());
    updateSource(sourceId, { telescopeId: scope.id });
    expect(fileScopes()).toEqual([scope.id]);
    expect(sessions()[0].telescopeId).toBe(scope.id);
    expect(primary()).toBe(scope.id);
  });

  it('moves what it tagged, and clears it for "not sure"', async () => {
    const { sourceId } = await link(tree(), { telescopeId: scope.id, opticalConfigId: reducer.id });
    updateSource(sourceId, { telescopeId: other.id });
    expect(fileScopes()).toEqual([other.id]);
    expect(sessions()[0]).toMatchObject({ telescopeId: other.id, opticalConfigId: null });
    updateSource(sourceId, { telescopeId: null });
    expect(fileScopes()).toEqual([null]);
    expect(sessions()[0].telescopeId).toBeNull();
    expect(primary()).toBeNull();
  });

  it('leaves a hand-corrected night alone', async () => {
    const root = tree();
    write(root, NIGHT_2, 'b'.repeat(60));
    const { sourceId } = await link(root, { telescopeId: scope.id });
    reassignSessionTelescope('M31', '2026-01-01', other.id);
    updateSource(sourceId, { telescopeId: null });
    expect(sessions().map(s => s.telescopeId)).toEqual([other.id, null]);
  });

  it('refuses a telescope or configuration that does not exist or does not match', async () => {
    const { sourceId } = await link(tree());
    expect(() => updateSource(sourceId, { telescopeId: 'nope' })).toThrow(/telescope/i);
    expect(() => updateSource(sourceId, { telescopeId: other.id, opticalConfigId: reducer.id })).toThrow(/configuration/i);
    await expect(link(tree(), { telescopeId: 'nope' })).rejects.toThrow(/telescope/i);
  });

  it('follows "Reassign all", so new nights get the replacement', async () => {
    const root = tree();
    const { sourceId } = await link(root, { telescopeId: scope.id, opticalConfigId: reducer.id });
    reassignAllSessionsTelescope(scope.id, other.id);
    expect(getLibrarySource(sourceId)).toMatchObject({ telescopeId: other.id, opticalConfigId: null });
  });
});
