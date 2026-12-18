import fs from 'fs';
import path from 'path';
import { describe, it, expect, afterAll, vi } from 'vitest';

/**
 * What measuring a library frame adds around the measurement itself: ASTAP runs only for a frame someone asked for,
 * and the sky value is filled in when a matching dark turns up after the frame was measured.
 */
const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-measure-extras-'));
  const data = _path.join(root, 'data');
  const library = _path.join(root, 'library');
  _fs.mkdirSync(data, { recursive: true });
  _fs.mkdirSync(_path.join(library, 'M42', '2026-11-20'), { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = library;
  return { root, library };
});

const mocks = vi.hoisted(() => ({ solve: vi.fn(), dark: vi.fn() }));
vi.mock('../../server/lib/annotate/astap', async importOriginal => ({
  ...(await importOriginal<typeof import('../../server/lib/annotate/astap')>()),
  getSolverStatus: () => ({ ready: true }),
  solve: mocks.solve,
}));
vi.mock('../../server/lib/frameAnalysis/darkLevel', () => ({ darkLevelFor: mocks.dark }));

import db from '../../server/lib/db';
import { fillMissingSky, measureLibraryFile } from '../../server/lib/frameAnalysis/service';

db.prepare('INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 0, ?)')
  .run('M42', 'M42', new Date().toISOString());

afterAll(() => fs.rmSync(TEST_DIRS.root, { recursive: true, force: true }));

function card(key: string, value: string | number): string {
  const v = typeof value === 'number' ? String(value).padStart(20) : `'${value.padEnd(8)}'`;
  return `${key.padEnd(8)}= ${v}`.padEnd(80);
}

/** A small flat frame pointed well away from the object, with no plate solution of its own. */
function addFrame(name: string): string {
  const W = 128, H = 96;
  const cards = [
    `SIMPLE  = ${'T'.padStart(20)}`.padEnd(80), card('BITPIX', 16), card('NAXIS', 2), card('NAXIS1', W), card('NAXIS2', H),
    card('BZERO', 32768), card('EXPTIME', 100), card('INSTRUME', 'Test Cam'), card('FOCALLEN', 300), card('XPIXSZ', 2.9),
    card('RA', 150), card('DEC', 40), card('DATE-OBS', '2026-11-20T04:00:00'), card('PIERSIDE', 'WEST'), 'END'.padEnd(80),
  ];
  const header = cards.join('').padEnd(2880, ' ');
  const data = Buffer.alloc(Math.ceil((W * H * 2) / 2880) * 2880);
  for (let i = 0; i < W * H; i++) data.writeInt16BE(1000 + (i % 7) - 32768, i * 2);
  const relPath = `M42/2026-11-20/${name}`;
  fs.writeFileSync(path.join(TEST_DIRS.library, relPath), Buffer.concat([Buffer.from(header, 'ascii'), data]));
  return relPath;
}

const storedSky = (relPath: string) =>
  (JSON.parse((db.prepare('SELECT metricsJson FROM frameMetrics WHERE relPath = ?').get(relPath) as { metricsJson: string }).metricsJson) as { sky: { darkBundle: string } | null }).sky;

describe('measuring a library frame', () => {
  it('never runs the solver unless the frame was asked for', async () => {
    mocks.dark.mockResolvedValue(null);
    mocks.solve.mockRejectedValue(new Error('no match'));
    await measureLibraryFile(addFrame('background.fit'));
    expect(mocks.solve).not.toHaveBeenCalled();
    await measureLibraryFile(addFrame('asked.fit'), false, { solve: true });
    expect(mocks.solve).toHaveBeenCalledTimes(1);
  });

  it('fills in the sky once a dark is added, and does not look again right away', async () => {
    mocks.dark.mockReset().mockResolvedValue(null);
    const relPath = addFrame('late-dark.fit');
    await measureLibraryFile(relPath);
    expect(storedSky(relPath)).toBeNull();

    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    await fillMissingSky([relPath]);
    mocks.dark.mockResolvedValue({ level: 500, bundle: 'Darks_100s' });
    await fillMissingSky([relPath]);
    expect(storedSky(relPath)).toBeNull();

    // Adding the sky is not a new measurement: the poor-night alert goes by this time.
    const measuredAt = () => (db.prepare('SELECT measuredAt FROM frameMetrics WHERE relPath = ?').get(relPath) as { measuredAt: string }).measuredAt;
    db.prepare("UPDATE frameMetrics SET measuredAt = '2026-11-01T00:00:00.000Z' WHERE relPath = ?").run(relPath);
    clock.mockReturnValue(start + 11 * 60_000);
    await fillMissingSky([relPath]);
    expect(measuredAt()).toBe('2026-11-01T00:00:00.000Z');
    expect(storedSky(relPath)?.darkBundle).toBe('Darks_100s');
    clock.mockRestore();
  });

  // A night can be hundreds of frames on a network share. Every answer here comes at once, as it does when no dark
  // matches, and the fill still has to give way: it once held every other request for 20 seconds.
  it('lets other work run between frames of a sky fill', async () => {
    mocks.dark.mockReset().mockResolvedValue(null);
    const paths = ['a.fit', 'b.fit', 'c.fit'].map(name => addFrame(`yield-${name}`));
    for (const p of paths) await measureLibraryFile(p);
    mocks.dark.mockClear();
    let lookedAtWhenOthersRan = -1;
    setImmediate(() => { lookedAtWhenOthersRan = mocks.dark.mock.calls.length; });
    await fillMissingSky(paths);
    expect(mocks.dark).toHaveBeenCalledTimes(3);
    expect(lookedAtWhenOthersRan).toBeGreaterThanOrEqual(0);
    expect(lookedAtWhenOthersRan).toBeLessThan(3);
  });
});
