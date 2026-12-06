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

  it('adds the dialog to the core exports', () => {
    const all = loadConnector();
    expect(typeof all.NebulisClient).toBe('function');
    expect(typeof all.NebulisDialog).toBe('function');
    expect(typeof all.svgForQt).toBe('function');
  });
});
