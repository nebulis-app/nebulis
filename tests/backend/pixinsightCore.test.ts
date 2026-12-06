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
