import { describe, it, expect, vi } from 'vitest';
import { spawnSync } from 'child_process';
import { CORE_SOURCE, DIALOG_SOURCE, evalPjsr, loadConnector, loadCore } from './helpers/pixinsightScript';

/**
 * NebulisCore.js is what another script (or an agent through an MCP server's `run_pjsr`) includes to
 * use the connector without its window. Loading it must read the saved settings as the dialog does,
 * and do nothing else: no console output, no window, no `main()`.
 */

/** A PixInsight-like environment: the saved settings and a console that records every call. */
function pixinsightGlobals(saved: Record<string, unknown>) {
  const calls: string[] = [];
  const consoleMock = new Proxy({}, { get: (_t, name) => (...args: unknown[]) => { calls.push(`${String(name)}(${args.join(',')})`); } });
  const Settings = { read: (key: string) => saved[key], write: vi.fn() };
  return { calls, globals: { console: consoleMock, Settings, File: { homeDirectory: '/home/astro' } } };
}

describe('NebulisCore.js', () => {
  it('has no menu entry, no window and no entry point', () => {
    expect(CORE_SOURCE).not.toMatch(/^#feature-id/m);
    // run_pjsr (pixinsight-connector) evaluates included files without PixInsight's preprocessor.
    expect(CORE_SOURCE).not.toMatch(/^\s*#/m);
    expect(CORE_SOURCE).not.toMatch(/\bfunction main\s*\(/);
    expect(CORE_SOURCE).not.toMatch(/\b(Dialog|Sizer|PushButton|MessageBox)\b/);
    expect(CORE_SOURCE).not.toMatch(/console\.show/);
  });

  it('has no regular expression that PixInsight\'s preprocessor would cut as a comment', () => {
    // PixInsight runs the C-like preprocessor on every script before evaluating it: in a pattern
    // like /^.*\//, the two slashes start a comment and the rest of the line disappears.
    for (const source of [CORE_SOURCE, DIALOG_SOURCE]) {
      const code = source.split('\n').filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
      expect(code.filter((line) => /\\\/\/|\\\/\*/.test(line))).toEqual([]);
    }
  });

  it('loads silently and reads the saved settings as the dialog does', () => {
    const { calls, globals } = pixinsightGlobals({
      'Nebulis/ServerUrl': 'http://nebulis.example:8090',
      'Nebulis/ApiKey': 'neb_saved_key',
      'Nebulis/DownloadDir': '/data/astro',
      'Nebulis/ParallelDownloads': 3,
    });
    const core = evalPjsr(CORE_SOURCE, globals);
    expect(calls).toEqual([]);
    expect(core.nebulisConfig.serverUrl).toBe('http://nebulis.example:8090');
    expect(core.nebulisConfig.apiKey).toBe('neb_saved_key');
    expect(core.nebulisConfig.downloadDir).toBe('/data/astro');
    expect(core.nebulisConfig.parallelDownloads).toBe(3);
    expect(globals.Settings.write).not.toHaveBeenCalled();
  });

  it('exports the client and the helpers, and nothing of the dialog', () => {
    const core = loadCore();
    for (const name of ['NebulisClient', 'NebulisSettings', 'planSubframeFiles', 'subframeLocalPath', 'calibrationBundlesFor']) {
      expect(typeof core[name], name).toBe('function');
    }
    expect(typeof core.NEBULIS_VERSION).toBe('string');
    expect(core.NebulisDialog).toBeUndefined();
    expect(core.svgForQt).toBeUndefined();
  });
});

describe('NebulisClient.request', () => {
  /** A client whose single request answers in turn from `answers`, and no wait between tries. */
  function clientAnswering(answers: Array<{ ok: boolean; statusCode: number; code?: string }>) {
    const core = loadCore();
    const client = new core.NebulisClient(core.nebulisConfig);
    const calls: string[] = [];
    client.requestOnce = (method: string, endpoint: string) => { calls.push(`${method} ${endpoint}`); return answers.shift(); };
    client.rateLimitWaitsMs = [0, 0, 0];
    return { client, calls };
  }

  it('tries again when the server says too many requests, and returns the answer that came through', () => {
    const { client, calls } = clientAnswering([
      { ok: false, statusCode: 429, code: 'RATE_LIMITED' },
      { ok: false, statusCode: 429, code: 'RATE_LIMITED' },
      { ok: true, statusCode: 200 },
    ]);
    expect(client.request('POST', '/api/v1/library/download/objects/M78/subframes/list', {}).ok).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it('gives up once the waits are spent, with RATE_LIMITED for the caller', () => {
    const { client, calls } = clientAnswering(Array.from({ length: 5 }, () => ({ ok: false, statusCode: 429, code: 'RATE_LIMITED' })));
    const res = client.request('GET', '/api/v1/library/objects');
    expect(res).toMatchObject({ ok: false, statusCode: 429, code: 'RATE_LIMITED' });
    expect(calls).toHaveLength(4);
  });

  it('does not try again on any other failure', () => {
    const { client, calls } = clientAnswering([{ ok: false, statusCode: 500 }, { ok: true, statusCode: 200 }]);
    expect(client.request('GET', '/api/v1/library/objects').ok).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it('waits long enough by default to see a new one-minute window', () => {
    const core = loadCore();
    const client = new core.NebulisClient(core.nebulisConfig);
    expect(client.rateLimitWaitsMs.reduce((a: number, b: number) => a + b, 0)).toBeGreaterThan(60_000);
  });
});

describe('NebulisConnector.js widgets', () => {
  it('uses no control it never creates (the Calibration Library Download read a destination field the dialog no longer has)', () => {
    const control = /\b(?:this|self|self2)\.([A-Za-z_]\w*(?:Edit|Label|Button|Combo|Tree|CheckBox|Box|Bar|Sizer|Control))\b/g;
    const used = new Set([...DIALOG_SOURCE.matchAll(control)].map(m => m[1]));
    const made = new Set([...DIALOG_SOURCE.matchAll(/\b(?:this|self)\.([A-Za-z_]\w*)\s*=\s*(?:new|function)\b/g)].map(m => m[1]));
    expect([...used].filter(name => !made.has(name))).toEqual([]);
  });
});

describe('calibration sets (nebulis-app/nebulis#138)', () => {
  const core = loadCore();
  it('reads a set\'s own type in a folder that holds several, as the server does', () => {
    expect(core.calibrationSetType('mixed', 'flat')).toBe('flat');
    expect(core.calibrationSetType('mixed', null)).toBe('mixed');
    expect(core.calibrationSetType('dark', 'flat')).toBe('dark');
    expect(core.calibrationTypeLabel('flatDark')).toBe('Flat darks');
    expect(core.calibrationTypeLabel('bias')).toBe('Bias');
  });

  it('lists every filter of a set once, not only the first file\'s', () => {
    const files = ['VIS', 'Astro', 'HO', 'VIS', undefined].map(f => ({ info: f ? { filterLabel: f } : {} }));
    expect(core.calibrationSetFilters(files)).toEqual(['VIS', 'Astro', 'HO']);
  });

  it('keeps each filter\'s and angle\'s share of one set apart, each with what to ask the server for', () => {
    const flat = (filter: string, angle: number | null) => ({ scope: null, folderName: 'CALI_FRAME', key: 'flat|cam_0|x|1|2|x',
      name: `Flats_cam0_${filter}${angle === null ? '' : `_${angle}deg`}`, filter, cameraAngleDeg: angle, fileCount: 1, bytes: 10 });
    const plan = { groups: [
      { night: 'n1', filter: 'HO', flat: flat('HO', null), issues: [] },
      { night: 'n2', filter: 'HO', flat: flat('HO', null), issues: [] },
      { night: 'n1', filter: 'VIS', flat: flat('VIS', null), issues: [] },
      { night: 'n1', filter: 'L', flat: flat('L', 16), issues: [] },
      { night: 'n2', filter: 'L', flat: flat('L', 196), issues: [] },
    ] };
    const { bundles } = core.calibrationBundlesFor(plan, []);
    expect(bundles.map((b: { name: string; share: unknown }) => [b.name, b.share])).toEqual([
      ['Flats_cam0_HO', { filter: 'HO', cameraAngleDeg: null }],
      ['Flats_cam0_VIS', { filter: 'VIS', cameraAngleDeg: null }],
      ['Flats_cam0_L_16deg', { filter: 'L', cameraAngleDeg: 16 }],
      ['Flats_cam0_L_196deg', { filter: 'L', cameraAngleDeg: 196 }],
    ]);
    // The group's filter, for the flats' FILTER card in the copies (nebulis-app/nebulis#153).
    expect(bundles.map((b: { groupFilter: string | null }) => b.groupFilter)).toEqual(['HO', 'VIS', 'L', 'L']);
  });

  it("asks /library/file for a light's copy under the plan's filter (nebulis-app/nebulis#153)", () => {
    expect(core.lightFits({ filter: 'Duo-Band', planFilter: 'HO' })).toEqual({ frameType: 'light', filter: 'HO' });
    expect(core.lightFits({ filter: 'L' })).toEqual({ frameType: 'light', filter: 'L' });
    expect(core.lightFits({})).toEqual({ frameType: 'light', filter: null });
    expect(core.libraryFileEndpoint('NGC 1499/a b.fits', { frameType: 'light', filter: 'H&O' }))
      .toBe('/api/v1/library/file?path=NGC%201499%2Fa%20b.fits&frameType=light&filter=H%26O');
    expect(core.libraryFileEndpoint('a.fits', null)).toBe('/api/v1/library/file?path=a.fits');
  });
});

describe('fetchCalibrations: a DWARF CALI_FRAME folder', () => {
  const core = loadCore();
  it('gives each set its own type and all its filters, so the type list finds them', () => {
    const client = new core.NebulisClient(core.nebulisConfig);
    client.request = () => ({ ok: true, data: { groups: [{
      type: 'mixed', typeLabel: 'Calibration (mixed)', scope: null, folderName: 'CALI_FRAME',
      settingsGroups: [
        { key: 'flat|cam_0', frameType: 'flat', exposureSec: 0.1, files: ['VIS', 'Astro', 'HO'].map(f => ({ size: 1, info: { filterLabel: f } })) },
        { key: 'bias|cam_0', frameType: 'bias', exposureSec: 0.001, files: [{ size: 1, info: {} }] },
        { key: 'x', frameType: null, exposureSec: 1, files: [] },
      ],
    }] } });
    const sets = client.fetchCalibrations();
    expect(sets.map((s: { frameType: string; typeLabel: string; filter: string }) => [s.frameType, s.typeLabel, s.filter])).toEqual([
      ['flat', 'Flats', 'VIS, Astro, HO'],
      ['bias', 'Bias', ''],
      ['mixed', 'Calibration (mixed)', ''],
    ]);
  });

  it('asks the server for the plan\'s share only, and for the whole set from the library list', () => {
    const client = new core.NebulisClient(core.nebulisConfig);
    const bodies: unknown[] = [];
    client.request = (_m: string, _e: string, body: unknown) => { bodies.push(body); return { ok: true, data: { url: '/x' } }; };
    client.requestCalibrationDownloadLink(null, 'CALI_FRAME', 'k', { filter: 'HO', cameraAngleDeg: null });
    client.requestCalibrationDownloadLink(null, 'CALI_FRAME', 'k');
    expect(bodies).toEqual([
      { scope: null, folderName: 'CALI_FRAME', key: 'k', share: { filter: 'HO', cameraAngleDeg: null } },
      { scope: null, folderName: 'CALI_FRAME', key: 'k' },
    ]);
  });
});

describe('matchReviewFrames', () => {
  const { matchReviewFrames } = loadCore();
  const ws = '/home/astro/Nebulis/M76';
  const lights = (rig: string | null) => rig ? `${ws}/${rig}/lights` : `${ws}/lights`;
  const listed = [
    { path: 'M76/a.fits', name: 'a.fits', night: '2026-11-03', filter: 'Ha' },
    { path: 'M76/b.fits', name: 'b.fits', night: '2026-11-03', filter: 'Ha' },
  ];
  const paths = (r: { entries: Array<{ path: string }> }) => r.entries.map(e => e.path);

  it('finds a frame by its library path, or where a download under the folder put it, in either slash', () => {
    const r = matchReviewFrames([
      { frame: 'M76/a.fits', keep: false },
      { frame: 'C:\\Users\\astro\\Nebulis\\M76\\lights\\2026-11-03\\Ha\\b.fits'.replace('C:\\Users\\astro\\Nebulis\\M76', ws.split('/').join('\\')), keep: true },
    ], listed, lights, ws);
    expect(paths(r)).toEqual(['M76/a.fits', 'M76/b.fits']);
    expect(r.unmatched).toEqual([]);
  });

  it('finds a frame downloaded to any other folder by the end of its path', () => {
    const r = matchReviewFrames([{ frame: 'D:\\_nebulis_test\\lights\\2026-11-03\\Ha\\a.fits', keep: false },
      { frame: '/tmp/elsewhere/lights/2026-11-03/Ha/b.fits', keep: null }], listed, lights, ws);
    expect(r.entries).toEqual([
      { frame: 'D:\\_nebulis_test\\lights\\2026-11-03\\Ha\\a.fits', path: 'M76/a.fits', keep: false },
      { frame: '/tmp/elsewhere/lights/2026-11-03/Ha/b.fits', path: 'M76/b.fits', keep: null },
    ]);
  });

  it('tells frames of the same name apart by their rig folder, and needs the lights folder in the path', () => {
    const mixed = [
      { path: 'M76/r1/a.fits', name: 'a.fits', night: '2026-11-03', filter: 'Ha', rig: 'RIG_one' },
      { path: 'M76/r2/a.fits', name: 'a.fits', night: '2026-11-03', filter: 'Ha', rig: 'RIG_two' },
      { path: 'M76/a.fits', name: 'a.fits', night: '2026-11-03', filter: 'Ha' },
    ];
    const r = matchReviewFrames([
      { frame: '/other/RIG_two/lights/2026-11-03/Ha/a.fits', keep: false },
      { frame: '/other/lights/2026-11-03/Ha/a.fits', keep: false },
      { frame: '2026-11-03/Ha/a.fits', keep: false },
    ], mixed, lights, ws);
    expect(paths(r)).toEqual(['M76/r2/a.fits', 'M76/a.fits']);
    expect(r.unmatched).toEqual([{ frame: '2026-11-03/Ha/a.fits', message: 'Not a sub-frame of this object.' }]);
  });

  it('leaves out what is not a frame of the object, and a keep that is not true, false or null', () => {
    const r = matchReviewFrames([
      { frame: '/x/lights/2026-11-03/Ha/zzz.fits', keep: false },
      { frame: '/x/lights/2026-11-04/Ha/a.fits', keep: false },
      { frame: 'M76/a.fits', keep: 'yes' },
      { keep: false },
    ], listed, lights, ws);
    expect(r.entries).toEqual([]);
    expect(r.unmatched.map((u: { message: string }) => u.message)).toEqual([
      'Not a sub-frame of this object.', 'Not a sub-frame of this object.', 'keep must be true, false or null.', 'Not a sub-frame of this object.',
    ]);
  });
});

describe('planFiltersOf', () => {
  const { planFiltersOf } = loadCore();
  it('names the picked filters as the stacking plan does, from each listed file\'s planFilter', () => {
    const files = [{ filter: 'Halpha', planFilter: 'Ha' }, { filter: 'Halpha', planFilter: 'Ha' }, { filter: 'SII', planFilter: 'SII' }];
    expect(planFiltersOf(files, ['Halpha', 'SII'])).toEqual(['Ha', 'SII']);
  });
  it('keeps all filters as all, and the picked names with an older server or nothing listed', () => {
    expect(planFiltersOf([{ filter: 'Halpha', planFilter: 'Ha' }], [])).toEqual([]);
    expect(planFiltersOf([{ filter: 'Halpha' }], ['Halpha'])).toEqual(['Halpha']);
    expect(planFiltersOf([], ['Ha'])).toEqual(['Ha']);
  });
});

describe('NebulisConnector.js', () => {
  it('the core\'s DataType values are pjsr/DataType.jsh\'s', () => {
    const core = loadCore();
    // Read with no header included: the fallbacks in NebulisCore.js are what a run_pjsr include gets.
    const dt = evalPjsr(`${CORE_SOURCE}\nmodule.exports.dt = [DT_Boolean, DT_Int32, DT_Double, DT_String, DT_ByteArray];`).dt;
    expect(dt).toEqual([0, 5, 10, 13, 15]);
    expect(typeof core.NebulisAPI).toBe('object');
  });

  it('includes the core from its own folder and defines none of it again', () => {
    expect(DIALOG_SOURCE).toMatch(/^#include "NebulisCore\.js"$/m);
    expect(DIALOG_SOURCE).toMatch(/^#feature-id\s+NebulisConnector/m);
    expect(DIALOG_SOURCE).not.toMatch(/\bvar NEBULIS_VERSION\b/);
    expect(DIALOG_SOURCE).not.toMatch(/\bfunction (NebulisClient|NebulisSettings)\s*\(/);
  });

  it('downloads through the same run as NebulisAPI.download, so the two cannot drift', () => {
    expect(DIALOG_SOURCE).toMatch(/\brunDownload\(this\.client,/);
    for (const own of ['planSubframeFiles(', 'startLibraryFile(', 'writeDownloadManifests(', 'lightsAsZip(']) {
      expect(DIALOG_SOURCE, own).not.toContain(own);
    }
  });

  it('marks the object as processing once the lights are down, not when the download was stopped', () => {
    const run = CORE_SOURCE.slice(CORE_SOURCE.indexOf('function runDownload('), CORE_SOURCE.indexOf('function existingFolderOf('));
    const mark = run.indexOf('client.setProcessingStatus(objId, "processing")');
    expect(mark).toBeGreaterThan(run.indexOf('var stopped = dl.isCancelled();'));
    expect(run).toMatch(/if \(!stopped\) \{\s*try \{\s*client\.setProcessingStatus\(objId, "processing"\);/);
    // A server that refuses the status does not fail the download.
    expect(run).toMatch(/catch \(e\) \{[\s\S]*?dl\.log\("Could not mark /);
  });

  it('adds the dialog to the core exports', () => {
    const all = loadConnector();
    expect(typeof all.NebulisClient).toBe('function');
    expect(typeof all.NebulisDialog).toBe('function');
    expect(typeof all.svgForQt).toBe('function');
  });
});

describe('the connector\'s own help (jjmartres/nebulis#94)', () => {
  const core = loadCore();
  const topics = core.CONNECTOR_HELP as Array<{ id: string; title: string; html: string }>;

  it('has a topic for each part of the connector, each with its title and text', () => {
    expect(topics.map(t => t.id)).toEqual(['start', 'library', 'calibration', 'project', 'settings', 'scripts', 'trouble']);
    for (const t of topics) {
      expect(t.title, t.id).toBeTruthy();
      expect(t.html.length, t.id).toBeGreaterThan(80);
    }
  });

  it('closes every tag it opens, so a topic never swallows the next', () => {
    for (const t of topics) {
      for (const tag of ['p', 'ul', 'ol', 'li', 'b', 'i', 'pre']) {
        const open = (t.html.match(new RegExp(`<${tag}>`, 'g')) ?? []).length;
        const close = (t.html.match(new RegExp(`</${tag}>`, 'g')) ?? []).length;
        expect(close, `${t.id} <${tag}>`).toBe(open);
      }
    }
  });

  it('names in bold only controls the dialog has, with the words they show', () => {
    const literals = [...DIALOG_SOURCE.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => m[1].replace(/&&/g, '&'));
    const named = topics.flatMap(t => [...t.html.matchAll(/<b>(.*?)<\/b>/g)].map(m => m[1].replace(/&amp;/g, '&')));
    expect(named.length).toBeGreaterThan(20);
    expect(named.filter(name => !literals.some(l => l.includes(name)))).toEqual([]);
  });

  it('points to Nebulis\'s own Help page on the server in Settings', () => {
    expect(core.connectorHelpUrl('http://nebulis.local:8080/')).toBe('http://nebulis.local:8080/help?section=pixinsight');
    expect(core.connectorHelpUrl('')).toBe('http://<your Nebulis server>/help?section=pixinsight');
  });

  it('opens from a ? Help button in the header', () => {
    expect(DIALOG_SOURCE).toContain('this.helpToolButton.text = "? Help"');
    expect(DIALOG_SOURCE).toContain('headerSizer.add(this.helpToolButton)');
    expect(DIALOG_SOURCE).toContain('(new NebulisHelpDialog()).execute()');
  });
});

describe('the object list (jjmartres/nebulis#95)', () => {
  const { objectToolTip } = loadCore();

  it('shows the full name, then the other names, each once', () => {
    expect(objectToolTip({
      id: 'ngc-6888', name: 'Crescent Nebula', displayName: 'Crescent Nebula', catalogId: 'NGC 6888',
      aliases: ['NGC6888', 'Caldwell 27'], nicknames: ['crescent nebula'],
    })).toBe('Crescent Nebula\nNGC 6888, Caldwell 27');
  });

  it('is the name alone when the object has no other', () => {
    expect(objectToolTip({ id: 'sh2-155', name: 'Sh2-155' })).toBe('Sh2-155');
    expect(objectToolTip({ id: 'm78' })).toBe('m78');
  });

  it('fits the name column after every fill, and puts the tooltip on the name', () => {
    expect(DIALOG_SOURCE).toContain('node.setToolTip(0, objectToolTip(obj))');
    expect(DIALOG_SOURCE).toMatch(/this\.fitObjectNameColumn\(\);\s*\};/);
    expect(DIALOG_SOURCE).toContain('tree.adjustColumnWidthToContents(0)');
  });
});

describe('a refused API key (jjmartres/nebulis#96)', () => {
  const core = loadCore();

  it('points to where Nebulis makes keys, as the help does', () => {
    expect(core.API_KEY_REJECTED).toContain('Settings → API keys');
    const help = (core.CONNECTOR_HELP as Array<{ html: string }>).map(t => t.html).join(' ');
    expect(help).toContain('<i>Settings → API keys</i>');
    // The troubleshooting topic quotes the status as the user sees it.
    expect(core.API_KEY_REJECTED).toContain('API Key required or invalid');
    expect(help).toContain('<i>API Key required or invalid</i>');
  });

  it('is the message both connection tests show, and the old menu is gone', () => {
    expect(DIALOG_SOURCE.match(/connStatusLabel\.text = API_KEY_REJECTED;/g)).toHaveLength(2);
    expect(DIALOG_SOURCE + CORE_SOURCE).not.toContain('Account > API Key');
  });
});

describe('the size of a download, and the room on the disk (jjmartres/nebulis#99)', () => {
  const MB = 1024 * 1024;
  const NIGHT1 = '2026-11-01';
  const NIGHT2 = '2026-11-02';
  const FILES = [
    { path: 'p/a.fits', name: 'a.fits', night: NIGHT1, filter: 'Ha', planFilter: 'Ha', size: 100 * MB },
    { path: 'p/b.fits', name: 'b.fits', night: NIGHT1, filter: 'Ha', planFilter: 'Ha', size: 200 * MB },
    { path: 'p/c.fits', name: 'c.fits', night: NIGHT2, filter: 'Ha', planFilter: 'Ha', size: 300 * MB },
  ];
  const DARK = { scope: null, folderName: 'DARKS', key: 'd1', name: 'Dark_300s', fileCount: 20, bytes: 1000 * MB };
  const LIGHTS = '/astro/Crescent_Nebula/lights';
  const OBJ = { id: 'ngc-6888', name: 'Crescent Nebula' };
  const PICK = { dates: [NIGHT1, NIGHT2], filters: [], keptOnly: true };

  /** The core over a fake disk: `onDisk` gives each file's size, `dirs` the folders that exist. */
  function setup(onDisk: Record<string, number> = {}, dirs: string[] = []) {
    const File = { homeDirectory: '/home/astro', exists: (p: string) => p in onDisk, directoryExists: (p: string) => dirs.includes(p) };
    class FileInfo { size: number; constructor(p: string) { this.size = onDisk[p] ?? 0; } }
    const m = evalPjsr(CORE_SOURCE, { File, FileInfo, Settings: { read: () => undefined, write: () => {} }, console: { writeln: () => {} } });
    m.nebulisConfig.downloadDir = '/astro';
    m.nebulisConfig.useDedicatedCalibrationsDir = false;
    const client = new m.NebulisClient(m.nebulisConfig);
    client.listSubframes = () => FILES;
    client.lastMissing = [];
    client.fetchStackingPlan = () => ({ groups: [{ night: NIGHT1, filter: 'Ha', dark: DARK, issues: [] }] });
    return { m, client };
  }
  const roomy = () => ({ free: 100000 * MB, volume: '/' });

  it('counts what is still to fetch, the lights already there at their size left out, and the calibration', () => {
    const { m, client } = setup({ [`${LIGHTS}/${NIGHT1}/Ha/a.fits`]: 100 * MB });
    const est = m.estimateDownload(client, OBJ, PICK, {}, roomy);
    expect(est.lights).toEqual({ files: 2, bytes: 500 * MB, here: 1 });
    expect(est.calibration).toEqual({ sets: 1, files: 20, bytes: 1000 * MB, here: 0 });
    expect([est.files, est.bytes]).toEqual([22, 1500 * MB]);
    // The dark comes as a zip unpacked next to it: twice its size on the disk while it unpacks.
    expect(est.disks).toEqual([{ volume: '/', folder: '/astro/Crescent_Nebula', bytes: 2500 * MB, free: 100000 * MB }]);
    expect(est.enough).toBe(true);
  });

  it('leaves out a calibration set already here, and the calibration when it is not asked for', () => {
    const { m, client } = setup({}, ['/astro/Crescent_Nebula/calibrations/darks/Dark_300s']);
    expect(m.estimateDownload(client, OBJ, PICK, {}, roomy).calibration).toEqual({ sets: 0, files: 0, bytes: 0, here: 1 });
    const without = m.estimateDownload(client, OBJ, PICK, { calibrations: false }, roomy);
    expect(without.calibration).toBeNull();
    expect(without.bytes).toBe(600 * MB);
  });

  it('counts every light as one zip, twice on the disk: the zip, then what it unpacks to', () => {
    const { m, client } = setup({ [`${LIGHTS}/${NIGHT1}/Ha/a.fits`]: 100 * MB });
    const est = m.estimateDownload(client, OBJ, PICK, { asZip: true, calibrations: false }, roomy);
    expect(est.lights).toEqual({ files: 3, bytes: 600 * MB, here: 0 });
    expect(est.disks[0].bytes).toBe(1200 * MB);
  });

  it('says when a disk is short, and checks a dedicated calibration folder on its own disk', () => {
    const { m, client } = setup();
    m.nebulisConfig.useDedicatedCalibrationsDir = true;
    m.nebulisConfig.calibrationsDir = '/Volumes/Cal';
    const freeOf = (folder: string) => folder.startsWith('/Volumes/Cal')
      ? { free: 1500 * MB, volume: '/Volumes/Cal' } : { free: 100000 * MB, volume: '/' };
    const est = m.estimateDownload(client, OBJ, PICK, {}, freeOf);
    expect(est.disks.map((d: { volume: string; bytes: number }) => [d.volume, d.bytes / MB])).toEqual([['/', 600], ['/Volumes/Cal', 2000]]);
    expect(est.enough).toBe(false);
    const line = m.downloadSizeText(est);
    expect(line.warn).toBe(true);
    expect(line.text).toBe('To download: 3 sub-frame(s), 600.0 MB + 1 calibration set(s), 1000.0 MB (1.56 GB in all). ' +
                           'Not enough room on /Volumes/Cal: 1.95 GB needed, 1.46 GB free.');
  });

  it('still counts the lights when the calibration cannot be matched, and does not guess an unknown disk', () => {
    const { m, client } = setup();
    client.fetchStackingPlan = () => { throw new Error('The server did not answer'); };
    const est = m.estimateDownload(client, OBJ, PICK, {}, () => null);
    expect(est.calibration).toBeNull();
    expect(est.calibrationError).toBe('The server did not answer');
    expect(est.lights.files).toBe(3);
    expect(est.enough).toBeNull();
    expect(m.downloadSizeText(est)).toEqual({ text: 'To download: 3 sub-frame(s), 600.0 MB.', warn: false });
  });

  it('words the line for one disk with room, and for nothing left to fetch', () => {
    const { m, client } = setup();
    expect(m.downloadSizeText(m.estimateDownload(client, OBJ, PICK, { calibrations: false }, roomy)).text)
      .toBe('To download: 3 sub-frame(s), 600.0 MB. 97.66 GB free on the disk.');
    const all = Object.fromEntries(FILES.map(f => [`${LIGHTS}/${f.night}/Ha/${f.name}`, f.size]));
    const done = setup(all, ['/astro/Crescent_Nebula/calibrations/darks/Dark_300s']);
    expect(done.m.downloadSizeText(done.m.estimateDownload(done.client, OBJ, PICK, {}, roomy)))
      .toEqual({ text: 'Nothing to download: the ticked nights are here already, with their calibration.', warn: false });
  });

  const NIGHT3 = '2026-02-21';
  /** The library's own sub-frame count of each night, as the sessions list gives it. */
  const SESSIONS = [{ date: NIGHT1, subFrameCount: 2 }, { date: NIGHT2, subFrameCount: 1 }, { date: NIGHT3, subFrameCount: 0 }];
  /** The server answers 404 NO_FILES, not an empty list, when nothing of the pick matches. */
  const noFiles = (message: string) => () => { throw Object.assign(new Error(message), { code: 'NO_FILES', status: 404 }); };

  it('names the ticked nights the library has no sub-frame of', () => {
    const { m, client } = setup();
    const est = m.estimateDownload(client, OBJ, { ...PICK, dates: [NIGHT1, NIGHT2, NIGHT3] }, { calibrations: false, sessions: SESSIONS }, roomy);
    expect(est.emptyNights).toEqual([NIGHT3]);
    expect(m.downloadSizeText(est).text).toBe('To download: 3 sub-frame(s), 600.0 MB. 97.66 GB free on the disk. ' +
      `${NIGHT3} has no sub-frames in the library: link or import the folder again with sub-frames.`);
    expect(m.emptyNightsText([])).toBe('');
    // The window hands over the nights' counts; without them no night is ever called empty.
    expect(DIALOG_SOURCE).toContain('sessions: this.currentSessions });');
  });

  it('does not call a night empty when the filters or Kept sub-frames only leave it out', () => {
    const { m, client } = setup();
    client.listSubframes = () => FILES.filter(f => f.night === NIGHT1);
    const est = m.estimateDownload(client, OBJ, PICK, { calibrations: false, sessions: SESSIONS }, roomy);
    expect(est.emptyNights).toEqual([]);
    expect(m.downloadSizeText(est).text).not.toContain('in the library');
  });

  it('says why there is nothing to download when the server finds no file', () => {
    const { m, client } = setup();
    client.listSubframes = noFiles('No subframes found for the selected sessions');
    const hidden = m.estimateDownload(client, OBJ, PICK, { sessions: SESSIONS }, roomy);
    expect(hidden.calibration).toBeNull();
    expect(m.downloadSizeText(hidden)).toEqual({ warn: false,
      text: 'Nothing to download: no sub-frame of the ticked nights matches the filters and Kept sub-frames only.' });

    const empty = m.estimateDownload(client, OBJ, { ...PICK, dates: [NIGHT3] }, { sessions: SESSIONS }, roomy);
    expect(m.downloadSizeText(empty)).toEqual({ warn: false, text: 'Nothing to download. ' +
      `${NIGHT3} has no sub-frames in the library: link or import the folder again with sub-frames.` });
  });

  it('still reports files gone from disk, and any other failure', () => {
    const { m, client } = setup();
    client.listSubframes = noFiles('The 2 sub-frame(s) of the selected sessions are no longer on disk: rescan the folder they came from');
    expect(() => m.estimateDownload(client, OBJ, PICK, { sessions: SESSIONS }, roomy)).toThrow('rescan');
    client.listSubframes = () => { throw Object.assign(new Error('The server could not list the sub-frames'), { code: 'API_ERROR' }); };
    expect(() => m.estimateDownload(client, OBJ, PICK, { sessions: SESSIONS }, roomy)).toThrow('could not list');
  });

  it('reads the free room from df on macOS and Linux, and from PowerShell on Windows', () => {
    const { parseFreeSpace } = loadCore();
    const mac = 'Filesystem   1024-blocks      Used Available Capacity  Mounted on\n' +
                '/dev/disk5s1  1952560000 900000000 1052560000    47%    /Volumes/Astro Data\n';
    expect(parseFreeSpace('MACOSX', mac)).toEqual({ free: 1052560000 * 1024, volume: '/Volumes/Astro Data' });
    const linux = 'Filesystem     1024-blocks     Used Available Capacity Mounted on\n/dev/nvme0n1p2  960000000 400000000 512000000      44% /\n';
    expect(parseFreeSpace('Linux', linux)).toEqual({ free: 512000000 * 1024, volume: '/' });
    expect(parseFreeSpace('MSWindows', 'D\t734003200\r\n')).toEqual({ free: 734003200, volume: 'D:' });
    expect(parseFreeSpace('MSWindows', '')).toBeNull();
    expect(parseFreeSpace('Linux', 'df: /nowhere: No such file or directory')).toBeNull();
  });

  it('asks df for one line in KB, and PowerShell for the drive of the folder, quotes and all', () => {
    const { freeSpaceCommand } = loadCore();
    expect(freeSpaceCommand('MACOSX', '/Users/astro/Astro Projects')).toEqual({ program: 'df', args: ['-Pk', '/Users/astro/Astro Projects'] });
    const win = freeSpaceCommand('MSWindows', "C:/Users/O'Brien/Astro");
    expect(win.program).toBe('powershell');
    expect(win.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-EncodedCommand']);
    const script = Buffer.from(win.args[3], 'base64').toString('utf16le');
    expect(script).toContain("Get-Item -LiteralPath 'C:/Users/O''Brien/Astro'");
    expect(script).toContain('.PSDrive');
  });

  // PowerShell closes a single-quoted string on the curly quotes too, so each one has to be doubled:
  // a folder named after an object from the server could otherwise run as part of the script.
  it.each(['\u2018', '\u2019', '\u201A', '\u201B'])('keeps a folder name with the quote %s inside the PowerShell string', (q) => {
    const { freeSpaceCommand } = loadCore();
    const win = freeSpaceCommand('MSWindows', `C:/Astro/x${q}; calc; ${q}`);
    const script = Buffer.from(win.args[3], 'base64').toString('utf16le');
    expect(script).toContain(`-LiteralPath 'C:/Astro/x${q}${q}; calc; ${q}${q}').PSDrive`);
  });

  it('measures the room of the nearest folder that exists, as the download creates the rest', () => {
    const { m } = setup({}, ['/astro', 'C:/Users']);
    expect(m.existingFolderOf('/astro/Crescent_Nebula/lights')).toBe('/astro');
    expect(m.existingFolderOf('C:\\Users\\astro\\Nebulis')).toBe('C:/Users');
    expect(m.existingFolderOf('/nowhere/at/all')).toBe('');
  });

  it('is in NebulisAPI for scripts, with the options of download', () => {
    const { m, client } = setup();
    m.NebulisAPI.client = () => client;
    client.fetchObjects = () => [OBJ];
    const est = m.NebulisAPI.estimate('Crescent Nebula', { dates: [NIGHT1], calibrations: false });
    expect(est.lights.files).toBe(3);
    expect(typeof est.enough === 'boolean' || est.enough === null).toBe(true);
  });

  it('shows in the dialog, counts again when a tick changes, and asks before a download the disk cannot hold', () => {
    // Under the destination, beside Download: in the options column it pushed the Tick buttons into the nights list.
    expect(DIALOG_SOURCE).toContain('whereSizer.add(this.downloadSizeLabel)');
    expect(DIALOG_SOURCE).not.toContain('downloadOptionsSizer.add(this.downloadSizeLabel)');
    for (const hook of ['this.filterTree.onNodeUpdated', 'this.keptOnlyCheck.onCheck', 'this.zipCheck.onCheck', 'this.calibrationCheck.onCheck']) {
      const body = DIALOG_SOURCE.slice(DIALOG_SOURCE.indexOf(hook), DIALOG_SOURCE.indexOf('};', DIALOG_SOURCE.indexOf(hook)));
      expect(body, hook).toContain('self.scheduleDownloadSize()');
    }
    const refresh = DIALOG_SOURCE.slice(DIALOG_SOURCE.indexOf('this.refreshFilterChoices = function'));
    expect(refresh.slice(0, refresh.indexOf('\n   };'))).toContain('this.scheduleDownloadSize()');
    expect(DIALOG_SOURCE).toMatch(/est && est\.enough === false[\s\S]{0,300}StdButton_Yes, StdButton_No/);
    expect(DIALOG_SOURCE).toContain('estimateDownload(this.client, this.selectedObject, pick,');
  });
});

describe('the downloaded folders, for WBPP (jjmartres/nebulis#102)', () => {
  const core = loadCore();

  it('knows macOS by any spelling of corePlatform, or by its own folders', () => {
    // PixInsight on macOS does not say "MACOSX": the clipboard got the Linux tools there.
    for (const p of ['MACOSX', 'MacOSX', 'macOS', 'Darwin', 'OSX']) expect(core.platformKind(p), p).toBe('mac');
    for (const p of ['MSWindows', 'Windows', 'win64']) expect(core.platformKind(p), p).toBe('windows');
    expect(core.platformKind('Linux')).toBe('unix');
    const onMac = evalPjsr(CORE_SOURCE, { File: { directoryExists: (d: string) => d === '/System/Library/CoreServices', homeDirectory: '/Users/a' } });
    expect(onMac.platformKind('')).toBe('mac');
    expect(onMac.copyTextCommands(undefined, '/x')[0].args[1]).toContain('/usr/bin/pbcopy');
  });

  it('shows a folder with the file manager of each system', () => {
    expect(core.revealFolderCommand('MACOSX', '/Users/astro/M 31')).toEqual({ program: '/usr/bin/open', args: ['/Users/astro/M 31'] });
    expect(core.revealFolderCommand('MSWindows', 'C:/Users/astro/M31')).toEqual({ program: 'explorer', args: ['C:\\Users\\astro\\M31'] });
    expect(core.revealFolderCommand('Linux', '/home/astro/M31')).toEqual({ program: 'xdg-open', args: ['/home/astro/M31'] });
  });

  it('copies with pbcopy on macOS, the path as an argument, then AppleScript with the path quoted', () => {
    const [pb, osa] = core.copyTextCommands('MACOSX', '/Users/astro/Say "hi"\\x');
    // osascript alone failed in PixInsight on macOS: pbcopy comes first.
    expect(pb).toEqual({ program: '/bin/sh', args: ['-c', 'printf %s "$1" | /usr/bin/pbcopy', 'sh', '/Users/astro/Say "hi"\\x'] });
    expect(osa).toEqual({ program: '/usr/bin/osascript', args: ['-e', 'set the clipboard to "/Users/astro/Say \\"hi\\"\\\\x"'] });
  });

  it('quotes the path for PowerShell', () => {
    const [cmd] = core.copyTextCommands('MSWindows', "C:/Users/O'Brien/lights");
    expect(cmd.program).toBe('powershell');
    expect(Buffer.from(cmd.args[3], 'base64').toString('utf16le')).toBe("Set-Clipboard -Value 'C:/Users/O''Brien/lights'");
  });

  it('doubles the curly quotes PowerShell also closes a string on', () => {
    const [cmd] = core.copyTextCommands('MSWindows', 'C:/Astro/\u2018a\u2019; calc; \u201Ab\u201B');
    expect(Buffer.from(cmd.args[3], 'base64').toString('utf16le')).toBe("Set-Clipboard -Value 'C:/Astro/\u2018\u2018a\u2019\u2019; calc; \u201A\u201Ab\u201B\u201B'");
  });

  it('hands the path to the shell as an argument on Linux, so nothing in it runs', () => {
    const tricky = '/home/astro/$(touch pwned) `id` "quoted"; rm -rf x';
    const cmds = core.copyTextCommands('Linux', tricky);
    expect(cmds.map((c: { args: string[] }) => c.args[1].split('| ')[1])).toEqual(['wl-copy', 'xclip -selection clipboard', 'xsel --clipboard --input']);
    for (const c of cmds) {
      expect(c.args[1]).not.toContain(tricky);
      expect(c.args.slice(2)).toEqual(['sh', tricky]);
    }
    // The same command with cat for the clipboard prints the path as it is.
    const out = spawnSync(cmds[0].program, [cmds[0].args[0], cmds[0].args[1].replace('wl-copy', 'cat'), ...cmds[0].args.slice(2)]);
    expect(out.stdout.toString()).toBe(tricky);
  });

  it('says which tool failed and why when none reaches the clipboard', () => {
    class ExternalProcess {
      isStarting = false; isRunning = false; exitCode = 1;
      stderr = { utf8ToString: () => 'No pasteboard\nmore' };
      start(program: string) { return program !== '/usr/bin/osascript'; }
      terminate() {}
    }
    const m = evalPjsr(CORE_SOURCE, { ExternalProcess, corePlatform: 'MACOSX', console: { writeln: () => {} } });
    expect(m.copyToClipboard('/x')).toEqual({ ok: false, platform: 'MACOSX', tried: ['/usr/bin/pbcopy: exit 1: No pasteboard', '/usr/bin/osascript: not started'] });
  });

  it('reads System.platform first, corePlatform (deprecated in PixInsight) only without it', () => {
    const base = { console: { writeln: () => {} } };
    const both = evalPjsr(CORE_SOURCE, { ...base, System: { platform: 'macOS' }, corePlatform: 'Linux' });
    expect(both.currentPlatform()).toBe('macOS');
    expect(evalPjsr(CORE_SOURCE, { ...base, System: {}, corePlatform: 'MSWindows' }).currentPlatform()).toBe('MSWindows');
    expect(evalPjsr(CORE_SOURCE, base).currentPlatform()).toBe('');
    // Nothing reads corePlatform but that fallback: it prints the deprecation in the console each time.
    expect(CORE_SOURCE.match(/corePlatform !== "undefined"/g)).toHaveLength(1);
    expect(CORE_SOURCE).toContain('discoveryCommands(currentPlatform())');
  });

  it('keeps the row under the lists one row, and puts the two buttons under the object\'s details', () => {
    // Next to the destination they cut Go to Calibration Library; on a row of their own, the window (which does
    // not grow) squeezed the object list into the details.
    expect(DIALOG_SOURCE).toMatch(/actionSizer\.add\(whereSizer, 100\);\s*actionSizer\.add\(this\.openCalTabButton\);\s*actionSizer\.add\(this\.downloadButton\);/);
    expect(DIALOG_SOURCE).toMatch(/infoSizer\.add\(this\.infoBox, 100\);\s*infoSizer\.add\(folderButtonsSizer\);/);
    expect(DIALOG_SOURCE).not.toContain('destinationSizer');
  });

  it('wires Copy path and Show folder, and says so after a download', () => {
    expect(DIALOG_SOURCE).toContain('folderButtonsSizer.add(this.copyPathButton)');
    expect(DIALOG_SOURCE).toContain('folderButtonsSizer.add(this.showFolderButton)');
    expect(DIALOG_SOURCE).toMatch(/this\.copyPathButton\.onClick = function\(\) \{\s*self\.copyDestination\(\);/);
    expect(DIALOG_SOURCE).toMatch(/this\.showFolderButton\.onClick = function\(\) \{\s*self\.showDestination\(\);/);
    expect(DIALOG_SOURCE).toContain('copyToClipboard(path)');
    expect(DIALOG_SOURCE).toContain('revealFolder(folder)');
    expect(DIALOG_SOURCE).toContain('Copy path, under the object\'s details, puts the lights folder on the clipboard.');
  });
});

describe('the new nights of every object at once (jjmartres/nebulis#98)', () => {
  const MB = 1024 * 1024;
  const f = (night: string, name: string, filter = 'Ha') => ({ path: `p/${name}`, name, night, filter, planFilter: filter, size: MB });
  const FILES: Record<string, ReturnType<typeof f>[]> = {
    m31: [f('2026-10-01', 'old.fits'), f('2026-11-01', 'a.fits'), f('2026-11-01', 'b.fits', 'OIII'),
          f('2026-12-01', 'c.fits'), f('2026-12-01', 'd.fits', 'OIII'), f('2026-12-03', 'e.fits')],
    never: [f('2026-12-01', 'x.fits')],
    m42: [f('2026-11-01', 'y.fits')],
  };
  const OBJECTS = [
    { id: 'm31', name: 'Andromeda' },
    { id: 'm33', name: 'Triangulum' },
    { id: 'never', name: 'Never' },
    { id: 'm42', name: 'Orion' },
    { id: 'broken', name: 'Broken' },
  ];

  function setup() {
    const m = loadCore();
    m.nebulisConfig.downloadDir = '/astro';
    const client = new m.NebulisClient(m.nebulisConfig);
    client.fetchSessions = (id: string) => {
      if (id === 'broken') throw new Error('Server is down');
      return [...new Set((FILES[id] || []).map(x => x.night))].map(date => ({ date }));
    };
    const asked: unknown[] = [];
    client.listSubframes = (id: string, pick: unknown) => { asked.push(pick); return FILES[id] || []; };
    // On disk: Andromeda's 2026-11-01 (one filter of it) and Orion's only night; Triangulum was never downloaded.
    const onDisk = new Set(['/astro/Andromeda/lights/2026-11-01/Ha/a.fits', '/astro/Orion/lights/2026-11-01/Ha/y.fits']);
    const folders = new Set(['/astro/Andromeda', '/astro/Never', '/astro/Orion', '/astro/Broken']);
    const plan = m.planNewNights(client, OBJECTS, {}, (p: string) => (onDisk.has(p) ? MB : -1), (p: string) => folders.has(p));
    return { m, client, plan, asked };
  }

  it('finds the nights after the last one on disk, for the objects downloaded here only', () => {
    const { plan, asked } = setup();
    // An older night left out stays out, and so does the other filter of a night already started.
    expect(plan.objects.map((o: { object: { id: string }; nights: string[]; files: number }) => [o.object.id, o.nights, o.files]))
      .toEqual([['m31', ['2026-12-01', '2026-12-03'], 3]]);
    expect(plan.files).toBe(3);
    expect(plan.bytes).toBe(3 * MB);
    // Triangulum has no folder: never asked. Never has a folder but nothing in it. Orion is up to date.
    expect(plan.checked).toBe(4);
    expect(plan.errors).toEqual([{ object: 'Broken', message: 'Server is down' }]);
    expect(asked).toEqual(Array(3).fill({ dates: expect.any(Array), filters: [], keptOnly: true }));
  });

  it('says what it found before asking, and what came after', () => {
    const { m, plan } = setup();
    const text = m.newNightsPlanText(plan);
    expect(text).toContain('New nights for 1 object(s):');
    expect(text).toContain('• Andromeda: 2026-12-01, 2026-12-03 (3 sub-frame(s), 3.0 MB)');
    expect(text).toContain('Could not check:\n• Broken: Server is down');
    expect(m.newNightsPlanText({ objects: [], files: 0, bytes: 0, checked: 2, errors: [] }))
      .toBe('No new night: the 2 object(s) downloaded here are up to date.');
    expect(m.newNightsPlanText({ objects: [], files: 0, bytes: 0, checked: 0, errors: [] })).toContain('No object downloaded here yet');

    const summary = m.newNightsSummaryText({ stopped: false, objects: [
      { object: { name: 'Andromeda' }, nights: ['2026-12-01'], result: { lights: { downloaded: 3, failed: [] }, calibration: { needed: true, downloaded: 2 } } },
      { object: { name: 'Orion' }, nights: ['2026-12-02'], error: 'Server is down' },
    ] });
    expect(summary).toContain('• Andromeda: 1 night(s), 3 file(s) downloaded, 2 calibration set(s)');
    expect(summary).toContain('• Orion: failed, Server is down');
    expect(summary).toContain('+ Directory');
  });

  it('stops before the next object when asked', () => {
    const { m, client, plan } = setup();
    const run = m.runNewNights(client, plan, {}, { isCancelled: () => true });
    expect(run).toEqual({ objects: [], stopped: true });
  });

  it('has a Fetch new nights button that asks first, and a script call', () => {
    expect(DIALOG_SOURCE).toContain('this.fetchNewButton.text = "Fetch new nights"');
    expect(DIALOG_SOURCE).toContain('searchSizer.add(this.fetchNewButton)');
    expect(DIALOG_SOURCE).toMatch(/newNightsPlanText\(plan\)[\s\S]{0,800}StdButton_Yes, StdButton_No/);
    expect(DIALOG_SOURCE).toContain('runNewNights(this.client, plan,');
    const m = loadCore();
    expect(typeof m.NebulisAPI.newNights).toBe('function');
    expect(typeof m.NebulisAPI.fetchNewNights).toBe('function');
  });
});

describe('the picture to publish and the chosen object (jjmartres/nebulis#100)', () => {
  const m = loadCore();
  const M42 = { id: 'm42', name: 'Orion Nebula', type: 'Emission Nebula', ra: '05h 35m 17.3s', dec: '-05° 23′ 28″', sizeArcmin: '85 x 60' };

  it('reads the library\'s coordinates in every form it keeps them', () => {
    expect(m.raDegrees('05h 35m 17.3s')).toBeCloseTo(83.822, 2);
    expect(m.raDegrees('05 35 17.3')).toBeCloseTo(83.822, 2);
    expect(m.raDegrees('5.588')).toBeCloseTo(83.82, 2);
    expect(m.raDegrees('83.82')).toBeCloseTo(83.82, 2);
    expect(m.raDegrees(null)).toBeNull();
    expect(m.decDegrees('-05° 23′ 28″')).toBeCloseTo(-5.391, 2);
    expect(m.decDegrees('−05 23 28')).toBeCloseTo(-5.391, 2);
    expect(m.decDegrees('+41 16 07.7')).toBeCloseTo(41.269, 2);
    expect(m.decDegrees('junk')).toBeNull();
    expect(m.angularDistance(10, 0, 20, 0)).toBeCloseTo(10, 6);
    expect(m.angularDistance(0, 89, 180, 89)).toBeCloseTo(2, 6);
  });

  it('lets a picture of the object through, and says how far a picture of another one is', () => {
    const near = m.publishTargetCheck(M42, { ra: 83.9, dec: -5.2, radius: 0.8 });
    expect(near).toMatchObject({ checked: true, inField: true, text: '' });
    // M31's field sent to M42.
    const far = m.publishTargetCheck(M42, { ra: 10.68, dec: 41.27, radius: 0.8 });
    expect(far.inField).toBe(false);
    expect(far.text).toMatch(/^The picture's astrometric solution puts its center \d+(\.\d)?° away from Orion Nebula, which is outside the picture \(1\.5° at most\)/);
    // A large object reaches past the picture's corner.
    expect(m.publishTargetCheck(M42, { ra: 83.82, dec: -3.6, radius: 0.8 }).inField).toBe(false);
    expect(m.publishTargetCheck(M42, { ra: 83.82, dec: -4.0, radius: 0.8 }).inField).toBe(true);
  });

  it('checks nothing without a solution, without coordinates, or for an object that moves', () => {
    expect(m.publishTargetCheck(M42, null).checked).toBe(false);
    expect(m.publishTargetCheck({ id: 'x', name: 'X' }, { ra: 1, dec: 1, radius: 1 }).checked).toBe(false);
    expect(m.publishTargetCheck({ ...M42, type: 'Comet' }, { ra: 1, dec: 1, radius: 1 }).checked).toBe(false);
    expect(m.viewSkyPosition({ isNull: false, window: { hasAstrometricSolution: false }, image: { width: 10, height: 10 } })).toBeNull();
  });

  it('reads the picture\'s center and corner from its solution, or its reference point', () => {
    const solved = evalPjsr(CORE_SOURCE, {
      Settings: { read: () => undefined, write: () => {} }, console: { writeln: () => {} }, File: { homeDirectory: '/home/astro' },
      Point: class { x: number; y: number; constructor(x: number, y: number) { this.x = x; this.y = y; } },
    });
    const win = { hasAstrometricSolution: true, imageToCelestial: (p: { x: number; y: number }) => ({ x: 83 + p.x / 1000, y: -5 + p.y / 1000 }) };
    const pos = solved.viewSkyPosition({ isNull: false, window: win, image: { width: 2000, height: 1000 } });
    expect(pos.ra).toBeCloseTo(84, 6);
    expect(pos.dec).toBeCloseTo(-4.5, 6);
    expect(pos.radius).toBeCloseTo(solved.angularDistance(84, -4.5, 83, -5), 6);
    const ref = solved.viewSkyPosition({ isNull: false, window: {}, image: {}, propertyValue: () => [83.8, -5.4] });
    expect(ref).toEqual({ ra: 83.8, dec: -5.4, radius: null });
  });

  it('asks in the dialog, and refuses in a script unless allowed', () => {
    expect(DIALOG_SOURCE).toMatch(/publishTargetCheck\(this\.selectedObject, viewSkyPosition\(view\)\)[\s\S]{0,500}StdButton_Yes, StdButton_No/);
    expect(DIALOG_SOURCE).toContain('allowOtherObject: true');
    expect(CORE_SOURCE).toContain('nebulisError("OTHER_OBJECT"');
  });
});

describe('a picture\'s processing history, sent with it (jjmartres/nebulis#101)', () => {
  const m = loadCore();
  const history = (list: string[]) => ({ length: list.length, at: (i: number) => ({ processId: () => list[i] }) });

  it('lists what the file brought, then what was applied since, oldest first', () => {
    expect(m.viewProcessHistory({ initialProcessing: history(['ImageIntegration']), processing: history(['SPCC', 'CurvesTransformation']) }))
      .toEqual(['ImageIntegration', 'SPCC', 'CurvesTransformation']);
    expect(m.viewProcessHistory({})).toEqual([]);
    expect(m.viewProcessHistory({ get processing() { throw new Error('no'); } })).toEqual([]);
  });

  it('writes it in ASCII, the same process twice in a row as x2, the oldest steps left out past the limit', () => {
    expect(m.processHistoryText([])).toBe('');
    expect(m.processHistoryText(['A', 'B', 'B', 'B', 'A'])).toBe('Processed in PixInsight: A > B x3 > A');
    const long = m.processHistoryText(Array.from({ length: 400 }, (_, i) => `Process${i}`));
    expect(long.length).toBeLessThanOrEqual(1500);
    expect(long).toMatch(/^Processed in PixInsight: \(\d+ earlier step\(s\)\) > Process\d+ > /);
    expect(long.endsWith('Process399')).toBe(true);
    expect(/^[\x20-\x7e]*$/.test(long)).toBe(true);
  });

  it('sends the processing the caller wrote for this publication instead of the view\'s history', () => {
    const view = { processing: history(['Script', 'Script', 'ICCProfileTransformation']) };
    const own = 'WBPP (ESD, PSF Signal Weight)\nSPCC \u00d7 2\nGHS stretch \u2192 0.15';
    expect(m.publishNotesText({ notes: own }, view)).toBe('WBPP (ESD, PSF Signal Weight)\nSPCC x 2\nGHS stretch > 0.15');
    // astroagent passes its text as `history`: taken as the notes too.
    expect(m.publishNotesText({ history: 'BlurXTerminator\nNoiseXTerminator' }, view)).toBe('BlurXTerminator\nNoiseXTerminator');
    expect(m.publishNotesText({ notes: '  ' }, view)).toBe('Processed in PixInsight: Script x2 > ICCProfileTransformation');
    expect(m.publishNotesText({ history: false }, view)).toBe('');
    expect(m.asciiNotes('caf\u00e9 \u00b5m 1.30\u2033/px -8\u00a0\u00b0C')).toBe('cafe um 1.30"/px -8 deg C');
    expect(m.asciiNotes('x'.repeat(9000)).length).toBe(8000);
  });

  it('has a tick in Publish, kept in Settings, and sends it', () => {
    expect(DIALOG_SOURCE).toContain('this.publishHistoryCheck.text = "With its processing history"');
    expect(DIALOG_SOURCE).toContain('publishChecks.add(this.publishHistoryCheck)');
    expect(DIALOG_SOURCE).toContain('history: this.publishHistoryCheck.checked');
    expect(CORE_SOURCE).toContain('SETTINGS_MODULE + "/PublishHistory"');
  });
});

describe('the Calibration Library tab: one row per filter of a set of flats (nebulis-app/nebulis#139)', () => {
  const m = loadCore();
  const files = ['flat_gain_2_bin_1_ir_0.fits', 'flat_gain_2_bin_1_ir_1.fits', 'flat_gain_2_bin_1_ir_2.fits']
    .map(n => ({ name: `cam_0/${n}`, size: 10 }));
  const entry = { scope: 's1', folderName: 'CALI_FRAME', key: 'flat|cam_0', name: 'Flats (DWARF 3 - bin 1, gain 2)', groupKey: 'g',
    filter: 'VIS, Astro, HO', filters: ['VIS', 'Astro', 'HO'], fileCount: 3, bytes: 30, files, exposure: null };
  const shares = ['VIS', 'Astro', 'HO'].map((filter, i) => ({ name: `Flats_cam0_${filter}`, filter, cameraAngleDeg: null,
    fileCount: 1, bytes: 10, fileNames: [files[i].name] }));

  it('splits a set the server splits, each row with its share, its files and its own id', () => {
    const rows = m.calibrationSetRows(entry, shares);
    expect(rows.map((r: { name: string; filter: string; share: unknown; files: unknown[] }) => [r.name, r.filter, r.share, r.files.length])).toEqual([
      ['Flats (DWARF 3 - bin 1, gain 2) VIS', 'VIS', { filter: 'VIS', cameraAngleDeg: null }, 1],
      ['Flats (DWARF 3 - bin 1, gain 2) Astro', 'Astro', { filter: 'Astro', cameraAngleDeg: null }, 1],
      ['Flats (DWARF 3 - bin 1, gain 2) HO', 'HO', { filter: 'HO', cameraAngleDeg: null }, 1],
    ]);
    expect(new Set(rows.map(m.calibrationRowId)).size).toBe(3);
    expect(m.calibrationSetRows(entry, undefined)).toEqual([entry]);
    expect(m.calibrationSetRows(entry, [shares[0]])).toEqual([entry]);
  });

  it('ticks only the plan\'s share: the HO lights tick the HO row, not VIS or Astro', () => {
    const rows = m.calibrationSetRows(entry, shares);
    const ho = { type: 'flat', scope: 's1', folderName: 'CALI_FRAME', key: 'flat|cam_0', share: { filter: 'HO', cameraAngleDeg: null } };
    const ids = m.calibrationRowIdsOf(ho);
    expect(rows.filter((r: object) => ids.includes(m.calibrationRowId(r))).map((r: { filter: string }) => r.filter)).toEqual(['HO']);
    // The plan may know an angle from the FITS header that the list does not: the row is still found.
    const angled = m.calibrationRowIdsOf({ ...ho, share: { filter: 'HO', cameraAngleDeg: 12 } });
    expect(rows.filter((r: object) => angled.includes(m.calibrationRowId(r))).map((r: { filter: string }) => r.filter)).toEqual(['HO']);
    // A set shown whole is ticked whole.
    expect(m.calibrationRowIdsOf(ho)).toContain(m.calibrationRowId(entry));
  });

  it('shows no exposure as "-", not "nulls"', () => {
    expect(m.calibrationExposureText(null)).toBe('-');
    expect(m.calibrationExposureText(undefined)).toBe('-');
    expect(m.calibrationExposureText(30)).toBe('30s');
    expect(m.calibrationExposureText(0)).toBe('0s');
  });

  it('downloads a row\'s share, and keeps the ticks by row', () => {
    expect(DIALOG_SOURCE).toContain('requestCalibrationDownloadLink(grp.scope, grp.folderName, grp.key, grp.share || null)');
    expect(DIALOG_SOURCE).toContain('calibrationRowIdsOf(match.bundles[b])');
    expect(DIALOG_SOURCE).not.toMatch(/calChecked\[calibrationSetId/);
    expect(DIALOG_SOURCE).not.toContain('grp.exposure + "s');
    expect(CORE_SOURCE).toContain('calibrationSetRows(entry, sg.shares)');
  });
});

describe('Publish: the nights it was made from (nebulis-app/nebulis#149)', () => {
  const { manifestNights, publishNightTicks } = loadCore();
  const DATES = ['2026-01-10', '2026-01-12', '2026-02-21'];

  it('reads the downloaded nights from the object\'s manifest.json, and nothing from another object\'s or a broken one', () => {
    const text = JSON.stringify({ objectId: 'ngc-1499', nights: ['2026-02-21', '2026-01-10'] });
    expect(manifestNights(text, 'ngc-1499')).toEqual(['2026-01-10', '2026-02-21']);
    expect(manifestNights(text, 'ngc-6888')).toEqual([]);
    expect(manifestNights('{not json', 'ngc-1499')).toEqual([]);
    expect(manifestNights('', 'ngc-1499')).toEqual([]);
    expect(manifestNights(JSON.stringify({ objectId: 'ngc-1499' }), 'ngc-1499')).toEqual([]);
  });

  it('ticks the downloaded nights, not the ones ticked in the Library tab', () => {
    // All nights ticked in the Library tab, only 2026-02-21 downloaded: made from that one.
    expect(publishNightTicks(DATES, ['2026-02-21'], DATES, {}))
      .toEqual({ '2026-01-10': false, '2026-01-12': false, '2026-02-21': true });
  });

  it('falls back to the Library tab\'s ticks when none of the object\'s nights was downloaded', () => {
    expect(publishNightTicks(DATES, [], ['2026-01-12'], {}))
      .toEqual({ '2026-01-10': false, '2026-01-12': true, '2026-02-21': false });
    expect(publishNightTicks(DATES, ['2025-12-01'], ['2026-01-12'], {})['2026-01-12']).toBe(true);
  });

  it('keeps a tick changed by hand, either way', () => {
    expect(publishNightTicks(DATES, ['2026-02-21'], DATES, { '2026-02-21': false, '2026-01-10': true }))
      .toEqual({ '2026-01-10': true, '2026-01-12': false, '2026-02-21': false });
  });
});
