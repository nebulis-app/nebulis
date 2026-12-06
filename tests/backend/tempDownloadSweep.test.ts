import { describe, it, expect, vi, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';

/**
 * MEDIUM 2, from auditreport.md: temp download ZIPs
 * (`os.tmpdir()/nebulis-<uuid>.zip`) were leaked two ways.
 *
 *  1. Eviction at the 200-entry cap dropped the map entry without unlinking
 *     `meta.filePath`, and the 10-minute sweeper only iterates entries still in
 *     the map, so those files were never reclaimed.
 *  2. The map is in-memory, so a restart orphaned every ZIP the previous process
 *     had handed out: the tokens died with the process and nothing ever looked
 *     at the files again.
 *
 * This file covers the boot sweep, which has to run at MODULE LOAD (before the
 * router is imported) to be useful. `vi.hoisted` creates the fixtures first.
 *
 * The sweep now also leaves alone any ZIP younger than
 * ORPHANED_TEMP_DOWNLOAD_AGE_MS: each test file runs in its own process, so one
 * worker's import must not delete a ZIP a sibling worker is building or
 * serving. The orphan fixture is backdated to stand for a previous process.
 */
const fixtures = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const _crypto = require('crypto') as typeof import('crypto');

  const orphanUuid = _crypto.randomUUID();
  const youngUuid = _crypto.randomUUID();
  const siblingUuid = _crypto.randomUUID();
  const dir = _os.tmpdir();

  // A previous process's leftover ZIP (name shape the route writes). Backdated
  // past the age rule, since a fresh one could belong to a live process.
  const orphan = _path.join(dir, `nebulis-${orphanUuid}.zip`);
  // A ZIP another live process may have just written: must survive the sweep.
  const young = _path.join(dir, `nebulis-${youngUuid}.zip`);
  // A non-UUID name with the same prefix: must NOT be swept (someone else could
  // own it, and the sweep is deliberately narrow).
  const sibling = _path.join(dir, `nebulis-${siblingUuid}-manual.zip`);
  // An unrelated file: obviously untouched.
  const unrelated = _path.join(dir, `nebulis-${siblingUuid}.txt`);

  _fs.writeFileSync(orphan, 'previous process leftover');
  _fs.writeFileSync(young, 'another live process');
  _fs.writeFileSync(sibling, 'keep me');
  _fs.writeFileSync(unrelated, 'keep me too');
  const twoHoursAgo = (Date.now() - 2 * 60 * 60 * 1000) / 1000;
  _fs.utimesSync(orphan, twoHoursAgo, twoHoursAgo);

  return { orphan, young, sibling, unrelated, orphanUuid, siblingUuid };
});

// Importing the router runs the boot sweep as a module side effect.
const { sweepOrphanedTempDownloads, ORPHANED_TEMP_DOWNLOAD_AGE_MS } =
  await import('../../server/routes/library');

const SWEEP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'neb-temp-sweep-'));

afterAll(() => {
  for (const p of [fixtures.orphan, fixtures.young, fixtures.sibling, fixtures.unrelated]) {
    try { fs.unlinkSync(p); } catch { /* already gone */ }
  }
  fs.rmSync(SWEEP_DIR, { recursive: true, force: true });
});

describe('temp download ZIP lifecycle', () => {
  it('sweeps an orphaned nebulis-<uuid>.zip left by a previous process', () => {
    expect(fixtures.orphanUuid).not.toBe(fixtures.siblingUuid); // distinct fixtures
    expect(fs.existsSync(fixtures.orphan)).toBe(false);
  });

  it('leaves a young nebulis-<uuid>.zip another live process may own', () => {
    expect(fs.existsSync(fixtures.young)).toBe(true);
  });

  it('leaves a same-prefix file with a non-UUID name alone', () => {
    expect(fs.existsSync(fixtures.sibling)).toBe(true);
  });

  it('leaves non-zip files alone', () => {
    expect(fs.existsSync(fixtures.unrelated)).toBe(true);
  });
});

describe('the sweep age boundary', () => {
  const zipInSweepDir = () => path.join(SWEEP_DIR, `nebulis-${randomUUID()}.zip`);
  const age = (file: string, agoMs: number) => {
    const seconds = (Date.now() - agoMs) / 1000;
    fs.utimesSync(file, seconds, seconds);
  };

  it('keeps a ZIP younger than the age and removes one past it', () => {
    const young = zipInSweepDir();
    const old = zipInSweepDir();
    fs.writeFileSync(young, 'PK');
    fs.writeFileSync(old, 'PK');
    age(young, 30 * 60_000);
    age(old, ORPHANED_TEMP_DOWNLOAD_AGE_MS + 60_000);

    sweepOrphanedTempDownloads(SWEEP_DIR);

    expect(fs.existsSync(young)).toBe(true);
    expect(fs.existsSync(old)).toBe(false);
  });

  it('removes a 30-minute-old ZIP once the hour has passed', () => {
    const recent = zipInSweepDir();
    fs.writeFileSync(recent, 'PK');
    age(recent, 30 * 60_000);

    sweepOrphanedTempDownloads(SWEEP_DIR, Date.now() + 31 * 60_000);

    expect(fs.existsSync(recent)).toBe(false);
  });

  it('does nothing when the temp dir cannot be listed', () => {
    expect(() => sweepOrphanedTempDownloads(path.join(SWEEP_DIR, 'missing'))).not.toThrow();
  });
});
