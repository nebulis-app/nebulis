import { describe, it, expect, vi } from 'vitest';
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
