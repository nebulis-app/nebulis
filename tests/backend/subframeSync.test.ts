import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import os from 'os';
import path from 'path';
import fs from 'fs';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads
// (paths.ts captures them at import time). Mirrors folderImport.test.ts.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-subframesync-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { syncSessionSubFrames, claimImportLock } from '../../server/lib/library/import';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { createProfile } from '../../server/lib/telescopes';
import { stmts } from '../../server/lib/library/objects';
import { getLibraryFileRow } from '../../server/lib/library/libraryFiles';
import { stubFits } from './helpers/fitsBytes';

function tmpDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// syncSessionSubFrames previously persisted its whole in-memory index snapshot
// via saveIndex(index, profile.id) — which stamps every untagged session
// library-wide with the syncing telescope and claims primaryTelescopeId for
// every unclaimed object, not just the one being synced. These tests cover
// the per-object-scoped replacement (import.ts:1053) and its canonical-id
// resolution.
describe('syncSessionSubFrames — scoped writes', () => {
  beforeAll(() => {
    // Keep enrichment/weather fully offline + fast.
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in tests')));
  });
  afterAll(() => {
    vi.unstubAllGlobals();
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  });
  beforeEach(() => {
    if (fs.existsSync(LIBRARY_DIR)) fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  });

  it('does not stamp or claim an object untouched by this sync', async () => {
    // Object B: pre-existing library object with an untagged session, wholly
    // unrelated to the sync below.
    stmts.upsertObject.run(
      'M42', 'M42', 1, new Date().toISOString(), 0, null,
      null, null, null, null, null, null, null, null, null,
    );
    stmts.addSession.run('M42', '2026-05-01');

    // Object A: a device exposing a _sub companion folder for NGC7293's
    // 2026-06-21 session (kind 'other' -> walker basePath '', so the sub
    // folder sits directly at localPath/NGC7293_sub).
    const deviceRoot = tmpDir('subsync-device-');
    fs.mkdirSync(path.join(deviceRoot, 'NGC7293_sub'));
    fs.writeFileSync(
      path.join(deviceRoot, 'NGC7293_sub', 'Light_NGC7293_10.0s_IRCUT_20260621-120000.fit'),
      stubFits('sub1').toString(),
    );

    const profile = createProfile({
      name: 'Test SeeStar (local)',
      kind: 'other',
      connectionType: 'local',
      localPath: deviceRoot,
    });

    expect(claimImportLock()).toBe(true);
    await syncSessionSubFrames('NGC7293', '2026-06-21', { telescopeId: profile.id });

    // Object A (the one synced) got the sub-frame and was stamped.
    const sessionA = stmts.getSession.get('NGC7293', '2026-06-21');
    expect(sessionA?.telescopeId).toBe(profile.id);
    const objA = stmts.getObject.get('NGC7293');
    expect(objA?.primaryTelescopeId).toBe(profile.id);
    expect(fs.existsSync(path.join(LIBRARY_DIR, 'NGC7293', 'Light_NGC7293_10.0s_IRCUT_20260621-120000.fit'))).toBe(true);

    // Object B — never touched by this run — must stay untagged and unclaimed.
    const sessionB = stmts.getSession.get('M42', '2026-05-01');
    expect(sessionB?.telescopeId).toBeNull();
    const objB = stmts.getObject.get('M42');
    expect(objB?.primaryTelescopeId).toBeNull();
  });

  it('resolves an alias objectId to the existing canonical library folder', async () => {
    // Pre-seed the canonical object with an existing library folder — mirrors
    // an object first imported under its canonical NGC id.
    fs.mkdirSync(path.join(LIBRARY_DIR, 'NGC7293'), { recursive: true });
    stmts.upsertObject.run(
      'NGC7293', 'NGC7293', 0, new Date().toISOString(), 0, null,
      null, null, null, null, null, null, null, null, null,
    );

    const deviceRoot = tmpDir('subsync-alias-device-');
    fs.mkdirSync(path.join(deviceRoot, 'NGC7293_sub'));
    fs.writeFileSync(
      path.join(deviceRoot, 'NGC7293_sub', 'Light_NGC7293_10.0s_IRCUT_20260621-120000.fit'),
      stubFits('sub1').toString(),
    );

    const profile = createProfile({
      name: 'Test SeeStar (local) 2',
      kind: 'other',
      connectionType: 'local',
      localPath: deviceRoot,
    });

    expect(claimImportLock()).toBe(true);
    // Caller passes the Caldwell alias "C63" — must land in the pre-existing
    // "NGC7293" library folder, not a brand-new "C63" one.
    await syncSessionSubFrames('C63', '2026-06-21', { telescopeId: profile.id });

    expect(fs.existsSync(path.join(LIBRARY_DIR, 'C63'))).toBe(false);
    const files = fs.readdirSync(path.join(LIBRARY_DIR, 'NGC7293'));
    expect(files).toContain('Light_NGC7293_10.0s_IRCUT_20260621-120000.fit');
  });

  it('matches a device _sub folder named with a catalog alias to the canonical object', async () => {
    // Object stored under its canonical id, but the device wrote the _sub
    // companion using the Caldwell name the user picked in the telescope app
    // ("C 63_sub"). The SeeStar-style _sub lookup must fold that alias before
    // comparing, or sub-frame sync finds nothing and hard-fails.
    fs.mkdirSync(path.join(LIBRARY_DIR, 'NGC7293'), { recursive: true });
    stmts.upsertObject.run(
      'NGC7293', 'NGC7293', 0, new Date().toISOString(), 0, null,
      null, null, null, null, null, null, null, null, null,
    );

    const deviceRoot = tmpDir('subsync-aliasfolder-device-');
    fs.mkdirSync(path.join(deviceRoot, 'C 63_sub'));
    fs.writeFileSync(
      path.join(deviceRoot, 'C 63_sub', 'Light_C63_10.0s_IRCUT_20260621-120000.fit'),
      stubFits('sub1').toString(),
    );

    const profile = createProfile({
      name: 'Test SeeStar alias folder',
      kind: 'other',
      connectionType: 'local',
      localPath: deviceRoot,
    });

    expect(claimImportLock()).toBe(true);
    await syncSessionSubFrames('NGC7293', '2026-06-21', { telescopeId: profile.id });

    const files = fs.readdirSync(path.join(LIBRARY_DIR, 'NGC7293'));
    expect(files).toContain('Light_C63_10.0s_IRCUT_20260621-120000.fit');
  });

  // Free up space decides what is safe to delete from the scope by comparing these rows with the
  // files in a `_sub` folder, so a row has to describe the bytes that are actually on disk. It used
  // to record the device's size instead, and the "already present" filter skipped any file that
  // existed at all, so an interrupted copy could never be healed and still looked complete.
  it('re-pulls a half-copied sub-frame and records the size that is actually on disk', async () => {
    const name = 'Light_NGC7293_10.0s_IRCUT_20260621-120000.fit';
    const deviceRoot = tmpDir('subsync-partial-device-');
    fs.mkdirSync(path.join(deviceRoot, 'NGC7293_sub'));
    fs.writeFileSync(path.join(deviceRoot, 'NGC7293_sub', name), stubFits('sub1').toString()); // 4 bytes on the device

    fs.mkdirSync(path.join(LIBRARY_DIR, 'NGC7293'), { recursive: true });
    fs.writeFileSync(path.join(LIBRARY_DIR, 'NGC7293', name), 'su');      // 2 of 4: interrupted copy

    const profile = createProfile({
      name: 'Test SeeStar partial download',
      kind: 'other',
      connectionType: 'local',
      localPath: deviceRoot,
    });

    expect(claimImportLock()).toBe(true);
    await syncSessionSubFrames('NGC7293', '2026-06-21', { telescopeId: profile.id });

    expect(fs.readFileSync(path.join(LIBRARY_DIR, 'NGC7293', name), 'utf8')).toBe(stubFits('sub1').toString());
    expect(getLibraryFileRow(`NGC7293/${name}`)?.bytes).toBe(stubFits('sub1').length);
  });

  // The other half of the same problem: when a copy fails, the partial file stays, and its row used
  // to claim the device's full size. That is exactly what a "safe to delete from the scope" check
  // must not be told, so the row has to come from the file that is actually here.
  it('records the bytes on disk, not the device size, when a copy fails', async (ctx) => {
    const name = 'Light_NGC7293_10.0s_IRCUT_20260621-120000.fit';
    const deviceRoot = tmpDir('subsync-fail-device-');
    const deviceFile = path.join(deviceRoot, 'NGC7293_sub', name);
    fs.mkdirSync(path.join(deviceRoot, 'NGC7293_sub'));
    fs.writeFileSync(deviceFile, stubFits('sub1').toString()); // 4 bytes on the device

    const destFile = path.join(LIBRARY_DIR, 'NGC7293', name);
    fs.mkdirSync(path.join(LIBRARY_DIR, 'NGC7293'), { recursive: true });
    fs.writeFileSync(destFile, 'su'); // 2 bytes, and the copy below cannot replace them

    const profile = createProfile({
      name: 'Test SeeStar failed download',
      kind: 'other',
      connectionType: 'local',
      localPath: deviceRoot,
    });

    fs.chmodSync(deviceFile, 0o000);
    try {
      // A root test runner reads it anyway; the copy would then succeed and this case cannot be set up.
      let unreadable = false;
      try { fs.readFileSync(deviceFile); } catch { unreadable = true; }
      if (!unreadable) { ctx.skip(); return; }

      expect(claimImportLock()).toBe(true);
      await syncSessionSubFrames('NGC7293', '2026-06-21', { telescopeId: profile.id });

      expect(fs.readFileSync(destFile, 'utf8')).toBe('su');
      expect(getLibraryFileRow(`NGC7293/${name}`)?.bytes).toBe(2);
    } finally {
      fs.chmodSync(deviceFile, 0o644);
    }
  });
});

// A file at the destination is not proof that the frame arrived intact. A copy
// cut short by a dropped SMB session, or a frame the telescope itself served
// from the wrong session, sits at the right name; the old existsSync() check
// counted both as done, so "Sync all sub-frames" answered "already synced" and
// could never repair them.
describe('syncSessionSubFrames — repairing what is already on disk', () => {
  const FRAME = 'Light_NGC7293_10.0s_IRCUT_20260621-120000.fit';

  beforeEach(() => {
    if (fs.existsSync(LIBRARY_DIR)) fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  });

  function deviceWith(frame: string) {
    const deviceRoot = tmpDir('subsync-repair-device-');
    fs.mkdirSync(path.join(deviceRoot, 'NGC7293_sub'));
    fs.writeFileSync(path.join(deviceRoot, 'NGC7293_sub', FRAME), frame);
    return createProfile({
      name: 'Test SeeStar (local) repair',
      kind: 'other',
      connectionType: 'local',
      localPath: deviceRoot,
    });
  }

  function plantLibraryCopy(bytes: string): string {
    const dest = path.join(LIBRARY_DIR, 'NGC7293', FRAME);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, bytes);
    return dest;
  }

  it('replaces a copy whose length does not match the telescope', async () => {
    const profile = deviceWith(stubFits('hello-fits').toString());
    const dest = plantLibraryCopy('hel');

    expect(claimImportLock()).toBe(true);
    await syncSessionSubFrames('NGC7293', '2026-06-21', { telescopeId: profile.id });

    expect(fs.readFileSync(dest, 'utf8')).toBe(stubFits('hello-fits').toString());
  });

  it('leaves a complete copy alone on an ordinary sync', async () => {
    const profile = deviceWith(stubFits('hello-fits').toString());
    const dest = plantLibraryCopy(stubFits('older-data').toString()); // same length, different frame

    expect(claimImportLock()).toBe(true);
    await syncSessionSubFrames('NGC7293', '2026-06-21', { telescopeId: profile.id });

    expect(fs.readFileSync(dest, 'utf8')).toBe(stubFits('older-data').toString());
  });

  it('replaces it when the run asks for every frame again', async () => {
    const profile = deviceWith(stubFits('hello-fits').toString());
    const dest = plantLibraryCopy(stubFits('older-data').toString());

    expect(claimImportLock()).toBe(true);
    await syncSessionSubFrames('NGC7293', '2026-06-21', {
      telescopeId: profile.id,
      forceRedownload: true,
    });

    expect(fs.readFileSync(dest, 'utf8')).toBe(stubFits('hello-fits').toString());
  });
});
