import { describe, expect, it } from 'vitest';
import { deriveRun, groupHistoryByDay } from '../../src/lib/backupRun';
import { localDateKeyOfTimestamp } from '../../src/lib/nightWindow';
import type { ImportHistoryEntry, ImportStatus } from '../../src/lib/api/library';

let nextId = 1;
function run(finishedAt: string, over: Partial<ImportHistoryEntry> = {}): ImportHistoryEntry {
  return {
    id: nextId++, startedAt: finishedAt, finishedAt, objectsTotal: 0, filesTotal: 0, newFiles: 0,
    bytesTotal: 0, bytesNew: 0, error: null, cancelled: false, canceled: false, files: null,
    telescopeId: 'scope', telescopeName: 'Seestar', transportKind: 'smb', skipped: null,
    objectsTouched: null, ...over,
  } as ImportHistoryEntry;
}

describe('groupHistoryByDay', () => {
  // Midday UTC, so the two days stay two days in every zone the suite runs in.
  const dayA = '2026-11-26T12';
  const dayB = '2026-11-24T12';

  it('folds runs that found nothing into one item, and keeps runs with files or errors on their own', () => {
    const days = groupHistoryByDay([
      run(`${dayA}:40:00Z`),
      run(`${dayA}:30:00Z`),
      run(`${dayA}:20:00Z`, { newFiles: 48, bytesNew: 900 }),
      run(`${dayA}:10:00Z`),
      run(`${dayA}:00:00Z`, { error: 'SMB refused' }),
      run(`${dayB}:00:00Z`, { newFiles: 1, bytesNew: 10 }),
    ]);

    expect(days.map(d => d.key)).toEqual([
      localDateKeyOfTimestamp(`${dayA}:00:00Z`),
      localDateKeyOfTimestamp(`${dayB}:00:00Z`),
    ]);
    expect(days[0].items.map(i => i.kind === 'quiet' ? `quiet:${i.entries.length}` : 'run'))
      .toEqual(['quiet:2', 'run', 'quiet:1', 'run']);
    expect(days[0]).toMatchObject({ newFiles: 48, bytesNew: 900, failures: 1 });
    expect(days[1]).toMatchObject({ newFiles: 1, failures: 0 });
  });

  it('does not count a canceled run as a failure', () => {
    const [day] = groupHistoryByDay([run(`${dayA}:00:00Z`, { error: 'Canceled', canceled: true, cancelled: true })]);
    expect(day.failures).toBe(0);
    expect(day.items[0].kind).toBe('run');
  });
});

describe('deriveRun', () => {
  const base = {
    running: true, warmingThumbnails: null, objectsTotal: 131, objectsDone: 131,
    currentObjectFilesTotal: 0, currentObjectFilesDone: 0, bytesTotal: 100, bytesDone: 100,
    startedAt: '2026-11-26T12:00:00Z',
  } as unknown as ImportStatus;
  const now = Date.parse('2026-11-26T12:00:34Z');

  it('says the run is finishing once every object is copied but it has not ended', () => {
    expect(deriveRun(base, now)).toMatchObject({ percent: 100, finishing: true, eta: 0 });
  });

  it('is not finishing while objects remain', () => {
    expect(deriveRun({ ...base, objectsDone: 100 }, now).finishing).toBe(false);
  });
});
