import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import db from '../../server/lib/db';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { deleteDamagedFiles, getDamagedCheck, startDamagedCheck, suspiciousFiles, type SizedFile } from '../../server/lib/library/damagedFiles';
import { addUnknownFolder, findUnknownFolders, setFolderIgnored } from '../../server/lib/library/unknownFolders';
import { checkDatabase, checkTableByTable } from '../../server/lib/databaseCheck';
import { recordLibraryFiles } from '../../server/lib/library/libraryFiles';

vi.mock('../../server/lib/library/postImport', async original => ({
  ...(await original<typeof import('../../server/lib/library/postImport')>()),
  runPostImport: () => ({ foreground: Promise.resolve(), done: Promise.resolve() }),
}));

const abs = (...parts: string[]): string => path.join(getLibraryDir(), ...parts);
function write(rel: string, bytes = 'picture'): void {
  fs.mkdirSync(path.dirname(abs(rel)), { recursive: true });
  fs.writeFileSync(abs(rel), bytes);
}

describe('which files are worth opening', () => {
  const file = (name: string, bytes: number, mtimeMs: number | null = 1): SizedFile =>
    ({ objectId: 'M1', relPath: `M1/night/${name}`, role: 'sub', bytes, mtimeMs });
  const usual = [1, 2, 3, 4].map(n => file(`usual${n}.fit`, 8000));
  const names = (rows: SizedFile[]): string[] => suspiciousFiles(rows).map(r => path.basename(r.relPath)).sort();

  it('skips the usual size, and opens what is smaller, odd, empty or not measured yet', () => {
    const odd = [file('short.fit', 5000), file('bigger.fit', 9000), file('empty.fit', 0), file('unread.fit', 0, null)];
    expect(names([...usual, ...odd])).toEqual(['bigger.fit', 'empty.fit', 'short.fit', 'unread.fit']);
  });

  it('skips a second camera with bigger frames, but not a repeated smaller size', () => {
    expect(names([...usual, ...[1, 2, 3].map(n => file(`cam${n}.fit`, 9000))])).toEqual([]);
    expect(names([...usual, ...[1, 2, 3].map(n => file(`cut${n}.fit`, 5000))])).toEqual(['cut1.fit', 'cut2.fit', 'cut3.fit']);
  });

  it('opens every file of a night with too few frames to compare', () => {
    expect(names([file('a.fit', 1), file('b.fit', 1)])).toEqual(['a.fit', 'b.fit']);
  });

  it('looks at other files only when they are known to be empty', () => {
    expect(names([file('a.jpg', 0), file('b.jpg', 10), file('c.jpg', 0, null), file('notes.json', 0)])).toEqual(['a.jpg']);
  });
});

describe('damaged files', () => {
  afterEach(() => {
    db.prepare("DELETE FROM libraryFiles WHERE objectId = 'DMGTEST'").run();
    db.prepare("DELETE FROM libraryObjects WHERE objectId = 'DMGTEST'").run();
    fs.rmSync(abs('DmgTest'), { recursive: true, force: true });
  });

  it('names a file that is really damaged, with the reason', async () => {
    write('DmgTest/2026-01-01/notfits.fit', 'hello');
    write('DmgTest/2026-01-01/empty.fit', '');
    recordLibraryFiles(['notfits.fit', 'empty.fit'].map(fileName => (
      { objectId: 'DMGTEST', folderName: 'DmgTest', sessionFolder: '2026-01-01', fileName, role: 'sub' as const })));
    startDamagedCheck();
    await vi.waitFor(() => expect(getDamagedCheck().running).toBe(false));
    expect(getDamagedCheck().files.filter(f => f.objectId === 'DMGTEST')).toEqual([
      { objectId: 'DMGTEST', path: 'DmgTest/2026-01-01/empty.fit', problem: 'empty' },
      { objectId: 'DMGTEST', path: 'DmgTest/2026-01-01/notfits.fit', problem: 'not-fits' },
    ]);
  });

  it('deletes damaged files and their records, leaving other files alone', async () => {
    db.prepare(
      "INSERT OR REPLACE INTO libraryObjects (objectId, folderName, fileCount, lastImport, deleted) VALUES ('DMGTEST', 'DmgTest', 3, ?, 0)",
    ).run(new Date().toISOString());
    write('DmgTest/2026-01-01/notfits.fit', 'hello');
    write('DmgTest/2026-01-01/empty.fit', '');
    write('DmgTest/2026-01-01/usable.jpg', 'picture');
    recordLibraryFiles([
      ...['notfits.fit', 'empty.fit'].map(fileName => (
        { objectId: 'DMGTEST', folderName: 'DmgTest', sessionFolder: '2026-01-01', fileName, role: 'sub' as const })),
      { objectId: 'DMGTEST', folderName: 'DmgTest', sessionFolder: '2026-01-01', fileName: 'usable.jpg', role: 'preview' as const },
    ]);
    startDamagedCheck();
    await vi.waitFor(() => expect(getDamagedCheck().running).toBe(false));
    expect(getDamagedCheck().count).toBe(2);

    const result = await deleteDamagedFiles();
    expect(result).toMatchObject({ removed: 2, skipped: 0 });
    expect(fs.existsSync(abs('DmgTest/2026-01-01/notfits.fit'))).toBe(false);
    expect(fs.existsSync(abs('DmgTest/2026-01-01/empty.fit'))).toBe(false);
    expect(fs.existsSync(abs('DmgTest/2026-01-01/usable.jpg'))).toBe(true);
    expect(db.prepare("SELECT relPath FROM libraryFiles WHERE objectId = 'DMGTEST'").all()).toEqual([
      { relPath: 'DmgTest/2026-01-01/usable.jpg' },
    ]);
    expect(getDamagedCheck().count).toBe(0);
    expect(getDamagedCheck().files).toEqual([]);
  });
});

describe('folders with no object', () => {
  const FOLDER = 'M 51';
  const PICTURE = `${FOLDER}/2026-03-04_22-00-00/Stacked_10_M51_10.0s_LP_20260304-220000.jpg`;
  afterEach(() => {
    db.prepare("DELETE FROM librarySessions WHERE objectId = 'M51'").run();
    db.prepare("DELETE FROM libraryFiles WHERE objectId = 'M51'").run();
    db.prepare("DELETE FROM libraryObjects WHERE objectId = 'M51'").run();
    setFolderIgnored(FOLDER, false);
    for (const name of [FOLDER, '@eaDir', '_archive', 'EmptyOne']) fs.rmSync(abs(name), { recursive: true, force: true });
  });
  const listed = async (): Promise<string[]> => (await findUnknownFolders()).folders.map(f => f.name);

  it("lists one with files, and not an empty one, the NAS's or Nebulis's own", async () => {
    write(PICTURE);
    write('@eaDir/x.jpg');
    write('_archive/x/dark.fit');
    fs.mkdirSync(abs('EmptyOne'), { recursive: true });
    const found = (await findUnknownFolders()).folders.filter(f => ['@eaDir', '_archive', 'EmptyOne', FOLDER].includes(f.name));
    expect(found).toEqual([{ name: FOLDER, files: 1, bytes: 7, partial: false, objectId: 'M51', status: 'new', usedFolder: null }]);
  });

  it('adds it where it is: the object, its night and its file, with nothing copied', async () => {
    write(PICTURE);
    expect(await addUnknownFolder(FOLDER)).toEqual({ objectId: 'M51', files: 1 });
    expect(db.prepare("SELECT folderName, layout, fileCount FROM libraryObjects WHERE objectId = 'M51'").get())
      .toEqual({ folderName: FOLDER, layout: 'nested', fileCount: 1 });
    expect(db.prepare("SELECT date FROM librarySessions WHERE objectId = 'M51'").all()).toEqual([{ date: '2026-03-04' }]);
    expect(db.prepare("SELECT relPath FROM libraryFiles WHERE objectId = 'M51'").all()).toEqual([{ relPath: PICTURE }]);
    expect(fs.readFileSync(abs(PICTURE), 'utf8')).toBe('picture');
    expect(await listed()).not.toContain(FOLDER);
  });

  it('refuses a folder whose object already exists, and a path outside the library', async () => {
    write(PICTURE);
    db.prepare("INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport, deleted) VALUES ('M51', 'M51', 0, '', 0)").run();
    expect((await findUnknownFolders()).folders.find(f => f.name === FOLDER)).toMatchObject({ status: 'in-library', usedFolder: 'M51' });
    await expect(addUnknownFolder(FOLDER)).rejects.toMatchObject({ code: 'OBJECT_EXISTS' });
    await expect(addUnknownFolder('../secrets')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('leaves no object behind when the folder holds nothing Nebulis can use', async () => {
    write(`${FOLDER}/readme.txt`);
    await expect(addUnknownFolder(FOLDER)).rejects.toMatchObject({ code: 'NOT_READABLE' });
    expect(db.prepare("SELECT 1 FROM libraryObjects WHERE objectId = 'M51'").get()).toBeUndefined();
  });

  it('stops listing an ignored folder until it is wanted again', async () => {
    write(PICTURE);
    setFolderIgnored(FOLDER, true);
    expect(await listed()).not.toContain(FOLDER);
    expect((await findUnknownFolders()).ignored).toContain(FOLDER);
    setFolderIgnored(FOLDER, false);
    expect(await listed()).toContain(FOLDER);
  });
});

describe('the database check', () => {
  it('finds a sound database sound, on the worker and table by table', async () => {
    expect(await checkDatabase()).toEqual([]);
    expect(await checkTableByTable()).toEqual([]);
  });
});
