import { describe, it, expect } from 'vitest';
import { fixFitsHeader } from '../../server/lib/fitsHeaderFix';
import { loadCore, loadConnector, DIALOG_SOURCE } from './helpers/pixinsightScript';

/**
 * Linking to the library's own files instead of copying them (nebulis-app/nebulis#190): the connector puts a link in
 * the lights folder for each light this computer reads in the library at the listed size, unless the server would
 * correct its header (#160), in which case it downloads the corrected copy as before.
 */

const core = loadCore();

/** A FITS primary header from `cards` ("KEY     = value"), padded to whole 2880-byte blocks. */
function header(cards: string[]): string {
  const all = ['SIMPLE  =                    T', ...cards, 'END'].map(c => c.padEnd(80)).join('');
  return all.padEnd(Math.ceil(all.length / 2880) * 2880);
}
const filterCard = (v: string) => `FILTER  = '${v.padEnd(8)}'`;
const typeCard = `IMAGETYP= 'Light Frame'`;

describe('libraryLocalPath', () => {
  it('puts the library path the server lists under the folder typed here, in either slash', () => {
    expect(core.libraryLocalPath('H:\\astro\\', 'M31/2026-11-20/Light_M31_60s.fit')).toBe('H:/astro/M31/2026-11-20/Light_M31_60s.fit');
    expect(core.libraryLocalPath('/Volumes/astro', '/M31/Light.fit')).toBe('/Volumes/astro/M31/Light.fit');
  });

  it('has no place here for a linked folder, a path climbing out, or no folder at all', () => {
    expect(core.libraryLocalPath('/Volumes/astro', '@src/abc/M31/Light.fit')).toBeNull();
    expect(core.libraryLocalPath('/Volumes/astro', 'M31/../../etc/passwd')).toBeNull();
    expect(core.libraryLocalPath('', 'M31/Light.fit')).toBeNull();
    expect(core.libraryLocalPath('  ', 'M31/Light.fit')).toBeNull();
  });
});

describe('lightNeedsHeaderFix: the server\'s rule (server/lib/fitsHeaderFix.ts)', () => {
  const cases: { name: string; cards: string[]; filter: string }[] = [
    { name: 'right filter and type', cards: [filterCard('Ha'), typeCard], filter: 'Ha' },
    { name: 'another filter name', cards: [filterCard('Duo-Band'), typeCard], filter: 'HO' },
    { name: 'no IMAGETYP', cards: [filterCard('Ha')], filter: 'Ha' },
    { name: 'no FILTER', cards: [typeCard], filter: 'Ha' },
    { name: 'padded value', cards: [`FILTER  = 'Ha      '           / filter`, typeCard], filter: 'Ha' },
    { name: 'a quote in the value', cards: [`FILTER  = 'L''s'`, typeCard], filter: "L's" },
    { name: 'a filter FITS cannot hold', cards: [filterCard('Ha'), typeCard], filter: 'Hα' },
    // 35 cards: the last block is full once END is in, so a missing card cannot be added.
    { name: 'no room for a missing card', cards: [filterCard('Ha'), ...Array.from({ length: 34 }, (_, i) => `HISTORY ${i}`)], filter: 'Ha' },
    { name: 'a COMMENT repeated', cards: [filterCard('Ha'), 'COMMENT a', 'COMMENT b', typeCard], filter: 'Ha' },
  ];

  it.each(cases)('agrees with the server: $name', ({ cards, filter }) => {
    const text = header(cards);
    const server = fixFitsHeader(Buffer.from(text, 'latin1'), { frameType: 'light', filter }) !== null;
    expect(core.lightNeedsHeaderFix('Light.fit', text, { planFilter: filter })).toBe(server);
  });

  it('reads the plan\'s filter first, then the file\'s', () => {
    const text = header([filterCard('Halpha'), typeCard]);
    expect(core.lightNeedsHeaderFix('a.fits', text, { filter: 'Halpha', planFilter: 'Ha' })).toBe(true);
    expect(core.lightNeedsHeaderFix('a.fits', text, { filter: 'Halpha' })).toBe(false);
  });

  it('lets XISF and compressed files through as the server serves them, and copies a header it cannot read', () => {
    expect(core.lightNeedsHeaderFix('a.xisf', null, { filter: 'Ha' })).toBe(false);
    expect(core.lightNeedsHeaderFix('a.fits.fz', null, { filter: 'Ha' })).toBe(false);
    expect(core.lightNeedsHeaderFix('a.fit', null, { filter: 'Ha' })).toBe(true);
    expect(core.lightNeedsHeaderFix('a.fit', 'not a FITS file', { filter: 'Ha' })).toBe(true);
    expect(core.lightNeedsHeaderFix('a.fit', header([filterCard('Ha'), typeCard]).replace('END', 'XYZ'), { filter: 'Ha' })).toBe(true);
  });
});

describe('splitLinkable', () => {
  const file = (name: string, size: number, filter = 'Ha', path = `M31/2026-11-20/${name}`) => ({ name, size, filter, night: '2026-11-20', path });
  const plan = (files: ReturnType<typeof file>[]) => ({
    fetch: files.map(f => ({ file: f, target: `/dl/M31/lights/${f.night}/${f.filter}/${f.name}` })),
    skip: [], bytes: files.reduce((n, f) => n + f.size, 0),
  });

  it('links the lights found at their size with the right header, and keeps the others to download', () => {
    const p = plan([file('a.fit', 100), file('b.fit', 100), file('c.fit', 100, 'HO'), file('d.fit', 100, 'Ha', '@src/x/d.fit')]);
    const sizes: Record<string, number> = { '/lib/M31/2026-11-20/a.fit': 100, '/lib/M31/2026-11-20/b.fit': 99, '/lib/M31/2026-11-20/c.fit': 100 };
    const heads: Record<string, string> = {
      '/lib/M31/2026-11-20/a.fit': header([filterCard('Ha'), typeCard]),
      '/lib/M31/2026-11-20/c.fit': header([filterCard('Duo-Band'), typeCard]),
    };
    const counts = core.splitLinkable(p, '/lib', (f: string) => sizes[f] ?? -1, (f: string) => heads[f] ?? null);
    expect(counts).toEqual({ linkable: 1, header: 1, notFound: 2 });
    expect(p.link.map((i: { file: { name: string }; source: string }) => [i.file.name, i.source])).toEqual([['a.fit', '/lib/M31/2026-11-20/a.fit']]);
    expect(p.fetch.map((i: { file: { name: string } }) => i.file.name)).toEqual(['b.fit', 'c.fit', 'd.fit']);
    expect(p.bytes).toBe(300);
  });
});

describe('linkCommands', () => {
  it('tries a symbolic link, then a hard link, with ln on macOS and Linux, paths as arguments', () => {
    const cmds = core.linkCommands('MACOSX', '/Volumes/astro/M31/a b.fit', '/dl/a b.fit');
    expect(cmds).toEqual([
      { program: 'ln', args: ['-s', '/Volumes/astro/M31/a b.fit', '/dl/a b.fit'] },
      { program: 'ln', args: ['/Volumes/astro/M31/a b.fit', '/dl/a b.fit'] },
    ]);
  });

  it('uses PowerShell on Windows, the script encoded and the paths quoted, backslashed', () => {
    const cmds = core.linkCommands('MSWINDOWS', "H:/astro/M31/it's.fit", 'C:/dl/a.fit');
    expect(cmds).toHaveLength(2);
    const scripts = cmds.map((c: { program: string; args: string[] }) => {
      expect(c.program).toBe('powershell');
      return Buffer.from(c.args[c.args.length - 1], 'base64').toString('utf16le');
    });
    expect(scripts[0]).toBe("New-Item -ItemType SymbolicLink -Path 'C:\\dl\\a.fit' -Target 'H:\\astro\\M31\\it''s.fit' | Out-Null");
    expect(scripts[1]).toContain('-ItemType HardLink');
  });
});

describe('linkRootOf', () => {
  it('links only when asked, here or in Settings, with a folder', () => {
    expect(core.linkRootOf({ linkLibraryFiles: true, libraryLocalDir: '/lib' }, {})).toBe('/lib');
    expect(core.linkRootOf({ linkLibraryFiles: false, libraryLocalDir: '/lib' }, {})).toBeNull();
    expect(core.linkRootOf({ linkLibraryFiles: false, libraryLocalDir: '/lib' }, { link: true })).toBe('/lib');
    expect(core.linkRootOf({ linkLibraryFiles: true, libraryLocalDir: '/lib' }, { link: false })).toBeNull();
    expect(core.linkRootOf({ linkLibraryFiles: true, libraryLocalDir: '' }, {})).toBeNull();
    expect(core.linkRootOf({ linkLibraryFiles: false }, { link: true, libraryDir: 'H:/astro' })).toBe('H:/astro');
    expect(core.linkRootOf({ linkLibraryFiles: true, libraryLocalDir: '/lib' }, { asZip: true })).toBeNull();
  });
});

describe('the summaries', () => {
  it('count the linked lights in the size line and in the end summary', () => {
    const est = { lights: { files: 2, bytes: 2048, here: 0, linked: 5 }, calibration: null, files: 2, bytes: 2048, disks: [], nights: 1, emptyNights: [] };
    expect(core.downloadSizeLine(est, false).text).toContain('5 more sub-frame(s) will be linked to the library');
    const none = { ...est, lights: { files: 0, bytes: 0, here: 0, linked: 5 }, files: 0, bytes: 0 };
    expect(core.downloadSizeLine(none, false).text).toBe('Nothing to download: 5 sub-frame(s) will be linked to the library.');
    const text = core.lightsSummaryText({ downloaded: 1, skipped: 0, linked: 5, linkFailed: 2, failed: [], stopped: false });
    expect(text).toContain('Linked to the library: 5 file(s)');
    expect(text).toContain('Downloaded because a link could not be made: 2 file(s)');
  });
});

describe('the Settings dialog', () => {
  it('has the option, off unless a folder is typed, and saves both', () => {
    expect(DIALOG_SOURCE).toContain("Link to the library's files when this computer can read them");
    expect(DIALOG_SOURCE).toMatch(/nebulisConfig\.linkLibraryFiles = this\.linkLibraryCheck\.checked && nebulisConfig\.libraryLocalDir\.length > 0/);
    const settings = new (loadConnector().NebulisSettings)();
    expect(settings.linkLibraryFiles).toBe(false);
    expect(settings.libraryLocalDir).toBe('');
  });
});
