import { describe, it, expect, vi } from 'vitest';

const DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-tidyname-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import Database from 'better-sqlite3';
import path from 'path';
import { tidyUnknownName } from '../../server/lib/library/tidyName';
import { telescopeTargetName } from '../../server/lib/telescopeTargetName';

describe('tidyUnknownName', () => {
  it.each([
    ['C2025R3PANSTARRS', 'C/2025 R3 (PANSTARRS)'],
    ['C2023A3(Tsuchinshan-ATLAS)', 'C/2023 A3 (Tsuchinshan-ATLAS)'],
    ['C-2023 A3', 'C/2023 A3'],
    ['161PHartley-IRAS', '161P/Hartley-IRAS'],
    ['12P Pons-Brooks', '12P/Pons-Brooks'],
    ['73P-B', '73P-B'],
    ['Skymosaic_mosaic', 'Skymosaic'],
    ['C-2023A3_mosaic', 'C/2023 A3'],
  ])('shows %s as %s, and leaves the result alone the next time', (given, title) => {
    expect(tidyUnknownName(given)).toBe(title);
    expect(tidyUnknownName(title)).toBe(title);
  });

  it.each(['My Custom Target', 'My mosaic', '12P Ha', '3D Test', 'C9', 'VdB 999', '_mosaic', 'Comet party'])('keeps %s as written', name => {
    expect(tidyUnknownName(name)).toBe(name);
  });
});

describe('telescopeTargetName', () => {
  it('has nothing a folder name cannot hold', () => {
    expect(telescopeTargetName('C/2025 R3 (PANSTARRS)')).toBe('C-2025 R3 (PANSTARRS)');
    expect(telescopeTargetName("Bode's Galaxy")).toBe("Bode's Galaxy");
  });
});

describe('objects already in the library', () => {
  it('get the tidied title at the next start, unless a person named them', async () => {
    await import('../../server/lib/library/objects');
    const first = (await import('../../server/lib/db')).default;
    first.close();

    const raw = new Database(path.join(DATA_DIR, 'nebulis.db'));
    const add = raw.prepare('INSERT INTO libraryObjects (objectId, objectName, folderName, catalogId, lastImport) VALUES (?, ?, ?, ?, ?)');
    add.run('C2025R3PANSTARRS', 'C2025R3PANSTARRS', 'C2025R3PANSTARRS', 'C2025R3PANSTARRS', 'x');
    add.run('Skymosaic_mosaic', 'Skymosaic_mosaic', 'Skymosaic_mosaic', 'Skymosaic_mosaic', 'x');
    add.run('C2024S1', 'My first comet', 'C2024S1', 'C2024S1', 'x');
    // Where a name typed in the app is kept.
    raw.prepare("INSERT INTO catalogOverrides (objectId, name, updatedAt) VALUES ('C2024S1', 'My first comet', 'x')").run();
    add.run('MyCustomTarget', 'My Custom Target', 'My Custom Target', 'MyCustomTarget', 'x');
    raw.close();

    vi.resetModules();
    await import('../../server/lib/library/objects');
    const db = (await import('../../server/lib/db')).default;
    const rows = db.prepare<[], { objectId: string; objectName: string; folderName: string }>('SELECT objectId, objectName, folderName FROM libraryObjects').all();
    const name = (id: string) => rows.find(r => r.objectId === id)?.objectName;
    expect(name('C2025R3PANSTARRS')).toBe('C/2025 R3 (PANSTARRS)');
    expect(name('Skymosaic_mosaic')).toBe('Skymosaic');
    expect(name('C2024S1')).toBe('My first comet');
    expect(name('MyCustomTarget')).toBe('My Custom Target');
    // Only the title: the folder keeps its spelling.
    expect(rows.find(r => r.objectId === 'C2025R3PANSTARRS')?.folderName).toBe('C2025R3PANSTARRS');
  });
});
