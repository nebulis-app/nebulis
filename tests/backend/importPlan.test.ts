import { describe, it, expect, vi } from 'vitest';
import { planObjectImport, recordedPathFor, type ObjectPlanInput, type RecordedFile } from '../../server/lib/library/importPlan';
import type { ImportFile } from '../../server/lib/library/importListing';

// The planner reads no disk and no database, so every rule is checked with plain data.

const SETTINGS = { importJpg: true, importFits: true, importThumbnails: true, importSubFrames: false };

function file(name: string, over: Partial<ImportFile> = {}): ImportFile {
  return { localName: name, sessionFolder: null, originalName: name, remotePath: `MyWorks/M42/${name}`, size: 100, fromSub: false, date: '2024-01-15', ...over };
}
const JPG = 'Stacked_10_M42_30.0s_IRCUT_20240115-220000.jpg';
const JPG2 = 'Stacked_11_M42_30.0s_IRCUT_20240115-221000.jpg';

function plan(over: Partial<ObjectPlanInput> & Pick<ObjectPlanInput, 'files'>) {
  return planObjectImport({
    settings: SETTINGS,
    tombstonedDates: new Set(),
    hasPriorImport: true,
    priorSessionDates: new Set(['2024-01-15']),
    localFolder: 'M42',
    recordedFiles: () => new Map<string, RecordedFile>(),
    ...over,
  });
}
const recorded = (...names: string[]) => () => new Map<string, RecordedFile>(names.map(n => [`M42/${n}`, { bytes: 100, missing: false }]));

describe('planObjectImport: which files are worth considering', () => {
  it('drops files the settings leave out and reports each with its size and name', () => {
    const p = plan({ files: [file(JPG), file('notes.xyz', { size: 7 })] });
    expect(p.files.map(f => f.localName)).toEqual([JPG]);
    expect(p.skips).toHaveLength(1);
    expect(p.skips[0]).toMatchObject({ size: 7, name: 'notes.xyz' });
    expect(p.removed).toEqual({ byType: 1, byTombstone: 0, byDate: 0 });
  });

  it('never takes a file from a deleted night, and reports it without a name', () => {
    const p = plan({ files: [file(JPG), file(JPG2, { date: '2024-01-16' })], tombstonedDates: new Set(['2024-01-16']) });
    expect(p.files.map(f => f.localName)).toEqual([JPG]);
    expect(p.skips).toEqual([{ reason: 'deleted-session', size: 0, name: null }]);
  });

  it('keeps only the asked-for night in a per-night sync, without reporting the rest as left behind', () => {
    const p = plan({ files: [file(JPG), file(JPG2, { date: '2024-01-16' })], targetDate: '2024-01-16' });
    expect(p.files.map(f => f.localName)).toEqual([JPG2]);
    expect(p.skips).toEqual([]);
    expect(p.removed.byDate).toBe(1);
  });

  it('judges a file in a _sub folder by the folder, not its name', () => {
    const p = plan({ files: [file(JPG, { fromSub: true })] });
    expect(p.files).toEqual([]); // sub-frames are off, and the directory outranks the name
    expect(p.skips).toHaveLength(1);
  });
});

describe('planObjectImport: what to do with the object', () => {
  it('skips an empty folder when the library has no such object', () => {
    expect(plan({ files: [], hasPriorImport: false }).action).toBe('skip-empty');
    expect(plan({ files: [file('notes.xyz')], hasPriorImport: false }).action).toBe('skip-empty');
  });

  it('does not treat an emptied folder as nothing to do when the object already exists', () => {
    const p = plan({ files: [], hasPriorImport: true });
    expect(p.action).toBe('transfer');
  });

  it('is up to date when every file is recorded at the listed size and its night is known', () => {
    expect(plan({ files: [file(JPG), file(JPG2)], recordedFiles: recorded(JPG, JPG2) }).action).toBe('up-to-date');
  });

  it('looks for files in their session folder when the object is nested', () => {
    const f = file(JPG, { sessionFolder: '2024-01-15_00-00-00' });
    expect(recordedPathFor('M42', f)).toBe('M42/2024-01-15_00-00-00/' + JPG);
    const rows = () => new Map<string, RecordedFile>([[recordedPathFor('M42', f), { bytes: 100, missing: false }]]);
    expect(plan({ files: [f], recordedFiles: rows }).action).toBe('up-to-date');
  });

  describe.each([
    ['one file has no row', { files: [file(JPG), file(JPG2)], recordedFiles: recorded(JPG) }],
    ['a recorded size differs from the listed size', { files: [file(JPG, { size: 101 })], recordedFiles: recorded(JPG) }],
    ['a row was seen missing', { files: [file(JPG)], recordedFiles: () => new Map([[`M42/${JPG}`, { bytes: 100, missing: true }]]) }],
    ['the listing gave no size', { files: [file(JPG, { size: undefined })], recordedFiles: recorded(JPG) }],
    ['the listed size is zero', { files: [file(JPG, { size: 0 })], recordedFiles: recorded(JPG) }],
    ['the night is not one the library has', { files: [file(JPG, { date: '2024-02-01' })], recordedFiles: recorded(JPG) }],
    ['the object has no usable folder', { files: [file(JPG)], localFolder: null, recordedFiles: recorded(JPG) }],
    ['the object is new', { files: [file(JPG)], hasPriorImport: false, recordedFiles: recorded(JPG) }],
  ] as Array<[string, Partial<ObjectPlanInput> & Pick<ObjectPlanInput, 'files'>]>)('takes the full path when %s', (_label, input) => {
    it('plans a transfer', () => {
      expect(plan(input).action).toBe('transfer');
    });
  });

  it('only reads the recorded files when the answer needs them', () => {
    const read = vi.fn(() => new Map<string, RecordedFile>());
    plan({ files: [], hasPriorImport: false, recordedFiles: read });                // nothing to compare
    plan({ files: [file(JPG)], hasPriorImport: false, recordedFiles: read });       // a new object
    plan({ files: [file(JPG)], localFolder: null, recordedFiles: read });           // no folder to look in
    expect(read).not.toHaveBeenCalled();
    plan({ files: [file(JPG)], recordedFiles: read });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
