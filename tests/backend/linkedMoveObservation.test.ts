import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-linkedmove-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { ensureLibraryDir, reclassifyObject, stmts } from '../../server/lib/library/objects';
import { getLocalSessions, moveObservation } from '../../server/lib/library/observations';
import { commitSource, rescanSource } from '../../server/lib/library/librarySources';
import { LIBRARY_DIR } from '../../server/lib/paths';

const SETTINGS = { importJpg: true, importFits: true, importSubFrames: true };
const STAR = 'TYC1495-1515-1';
const COMET = 'C2025A6Lemmon';
const roots: string[] = [];

afterAll(() => {
  vi.unstubAllGlobals();
  for (const r of roots) fs.rmSync(r, { recursive: true, force: true });
  db.close();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in tests')));
  for (const t of ['librarySessions', 'libraryDeletedSessions', 'libraryFiles', 'librarySources', 'notes', 'objectDesignationRedirects', 'libraryObjects']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  ensureLibraryDir();
});

/** Two nights of a star and one of a comet, as a DWARF 3 writes them. */
function makeRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-linkedmove-source-'));
  roots.push(root);
  const night = (target: string, day: string) => {
    const dir = path.join(root, `DWARF_RAW_TELE_${target}_EXP_15_GAIN_60_2025-10-${day}-20-37-31-463`);
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, `${target}_15s60_Astro_202510${day}-203750012_32C.fits`), `${target} ${day}`);
    fs.writeFileSync(path.join(dir, 'stacked.jpg'), `stack ${target} ${day}`);
  };
  night('TYC 1495-1515-1', '26');
  night('TYC 1495-1515-1', '28');
  night('C 2025 A6 Lemmon', '26');
  return root;
}

const filesOf = (objectId: string) =>
  db.prepare<[string], { sourcePath: string }>('SELECT sourcePath FROM libraryFiles WHERE objectId = ? ORDER BY sourcePath').all(objectId).map(r => r.sourcePath);
const nights = (objectId: string) => getLocalSessions(objectId).map(s => s.date).sort();
const nameOf = (objectId: string) => stmts.getObject.get(objectId)?.objectName;
const tree = (root: string) => fs.readdirSync(root, { recursive: true }).map(String).sort();

describe('moving a night that lives in a linked folder', () => {
  it('moves the night, leaves the other nights and the files on disk alone', async () => {
    const root = makeRoot();
    const before = tree(root);
    await commitSource(root, SETTINGS, { label: 'x' });
    expect(nights(STAR)).toEqual(['2025-10-26', '2025-10-28']);

    const result = moveObservation(STAR, '2025-10-26', COMET);

    expect(result.moved).toBe(2);
    expect(filesOf(COMET)).toHaveLength(4);
    expect(nights(COMET)).toEqual(['2025-10-26']);
    expect(nights(STAR)).toEqual(['2025-10-28']);
    expect(nameOf(COMET)).toBe('C/2025 A6 (Lemmon)');
    expect(tree(root)).toEqual(before);
    // Nothing was copied, so the managed library gets no folder for either object.
    expect(fs.readdirSync(LIBRARY_DIR).filter(n => !n.startsWith('.') && n !== '_archive')).toEqual([]);
  });

  it('keeps the move after a rescan, even when a moved file changed', async () => {
    const root = makeRoot();
    const { sourceId } = await commitSource(root, SETTINGS, { label: 'x' });
    moveObservation(STAR, '2025-10-26', COMET);
    const moved = filesOf(COMET);

    fs.writeFileSync(path.join(root, moved.find(p => p.includes('TYC') && p.endsWith('stacked.jpg'))!), 'a longer, newer stack');
    await rescanSource(sourceId, SETTINGS);

    expect(filesOf(COMET)).toEqual(moved);
    expect(nights(COMET)).toEqual(['2025-10-26']);
    expect(nights(STAR)).toEqual(['2025-10-28']);
  });

  it('does not send later nights of the source to the target', async () => {
    const root = makeRoot();
    const { sourceId } = await commitSource(root, SETTINGS, { label: 'x' });
    moveObservation(STAR, '2025-10-26', COMET);

    const later = path.join(root, 'DWARF_RAW_TELE_TYC 1495-1515-1_EXP_15_GAIN_60_2025-10-30-20-37-31-463');
    fs.mkdirSync(later);
    fs.writeFileSync(path.join(later, 'TYC 1495-1515-1_15s60_Astro_20251030-203750012_32C.fits'), 'later');
    await rescanSource(sourceId, SETTINGS);

    expect(nights(STAR)).toEqual(['2025-10-28', '2025-10-30']);
    expect(nights(COMET)).toEqual(['2025-10-26']);
  });

  it('can be moved back', async () => {
    const { sourceId } = await commitSource(makeRoot(), SETTINGS, { label: 'x' });
    moveObservation(STAR, '2025-10-28', COMET);
    moveObservation(COMET, '2025-10-28', STAR);
    await rescanSource(sourceId, SETTINGS);

    expect(nights(STAR)).toEqual(['2025-10-26', '2025-10-28']);
    expect(nights(COMET)).toEqual(['2025-10-26']);
  });

  it.each(['reclassified', 'rekeyed without a redirect'])('follows the target when it is %s', async how => {
    const { sourceId } = await commitSource(makeRoot(), SETTINGS, { label: 'x' });
    moveObservation(STAR, '2025-10-28', COMET);
    reclassifyObject(COMET, 'NGC7000', { remember: true });
    if (how !== 'reclassified') {
      // The boot migrations fold ids without recording a redirect. Only the moved night has to hold here.
      db.prepare('DELETE FROM objectDesignationRedirects').run();
    }
    await rescanSource(sourceId, SETTINGS);

    expect(nights('NGC7000')).toContain('2025-10-28');
    expect(nights(STAR)).toEqual(['2025-10-26']);
  });

  it('moves the copied and the linked files of one night together', async () => {
    await commitSource(makeRoot(), SETTINGS, { label: 'x' });
    const name = 'TYC 1495-1515-1_15s60_Astro_20251026-210000000_32C.fits';
    const from = path.join(LIBRARY_DIR, stmts.getObject.get(STAR)!.folderName);
    fs.mkdirSync(from, { recursive: true });
    fs.writeFileSync(path.join(from, name), 'copied');

    expect(moveObservation(STAR, '2025-10-26', COMET).moved).toBe(3);

    expect(fs.existsSync(path.join(from, name))).toBe(false);
    expect(nights(STAR)).toEqual(['2025-10-28']);
    expect(nights(COMET)).toEqual(['2025-10-26']);
  });
});
