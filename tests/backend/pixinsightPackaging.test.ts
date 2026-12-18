import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { resolveConnectorScriptPath, resolveConnectorCorePath } from '../../server/lib/pixinsightRepo';

/**
 * The PixInsight connector is not imported by any server code, so every packaging path has to carry it
 * by hand. Miss one and /plugins/pixinsight/ answers 500 in that build while every other test stays green.
 * This pins each hop: source tree, the three pkg builds (staging + asset list), and the Docker image.
 */

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const SOURCE = 'server/assets/pixinsight/NebulisConnector.js';
const CORE = 'server/assets/pixinsight/NebulisCore.js';
const PKG_BUILDS = [
  { name: 'mac', script: 'scripts/build-mac.mjs', config: 'installers/macos/pkg.config.json', releaseDir: 'releases/mac' },
  { name: 'mac-legacy', script: 'scripts/build-mac.mjs', config: 'installers/macos/pkg-legacy.config.json', releaseDir: 'releases/mac-legacy' },
  { name: 'win', script: 'scripts/build-win.mjs', config: 'installers/windows/pkg.config.json', releaseDir: 'releases/win' },
];

describe('PixInsight connector packaging', () => {
  it('both scripts exist in the source tree and the server resolves them', () => {
    expect(fs.existsSync(path.join(ROOT, SOURCE))).toBe(true);
    expect(path.resolve(resolveConnectorScriptPath())).toBe(path.join(ROOT, SOURCE));
    expect(fs.existsSync(path.join(ROOT, CORE))).toBe(true);
    expect(path.resolve(resolveConnectorCorePath())).toBe(path.join(ROOT, CORE));
  });

  it('the connector is PJSR, not Node JavaScript (which is why pkg builds stage both scripts as .pjsr, read as files)', () => {
    expect(read(SOURCE)).toMatch(/^\s*#(engine|feature-id)/m);
  });

  // The public mirror (scripts/sync-public.mjs) strips the native build scripts and installers/, so these
  // hops only exist, and only need checking, in this private repo.
  const nativeBuilds = PKG_BUILDS.filter(b => fs.existsSync(path.join(ROOT, b.script)) && fs.existsSync(path.join(ROOT, b.config)));
  describe.skipIf(nativeBuilds.length === 0).each(PKG_BUILDS)('$name build', ({ script, config, releaseDir }) => {
    it('build script copies both source scripts to assets/pixinsight/*.pjsr', () => {
      const src = read(script);
      expect(src).toContain("'assets', 'pixinsight'");
      expect(src).toContain("'server', 'assets', 'pixinsight', 'NebulisConnector.js'");
      expect(src).toContain("'NebulisConnector.pjsr'");
      expect(src).toContain("'server', 'assets', 'pixinsight', 'NebulisCore.js'");
      expect(src).toContain("'NebulisCore.pjsr'");
    });

    it('pkg config embeds the staged .pjsr as an asset, not as a compiled script', () => {
      const cfg = JSON.parse(read(config)) as { assets?: string[]; scripts?: string[] };
      // pkg looks for an asset from the folder its config is in, and leaves out one it does not find without a word.
      const embedded = (cfg.assets ?? []).map(a => path.resolve(ROOT, path.dirname(config), a));
      expect(embedded).toContain(path.join(ROOT, releaseDir, 'server/assets/pixinsight/NebulisConnector.pjsr'));
      expect(embedded).toContain(path.join(ROOT, releaseDir, 'server/assets/pixinsight/NebulisCore.pjsr'));
      const everything = JSON.stringify(cfg);
      expect(everything).not.toContain('NebulisConnector.js');
      expect(everything).not.toContain('NebulisCore.js');
    });
  });

  describe('Docker image', () => {
    it('Dockerfile copies the whole server/ folder', () => {
      expect(read('docker/Dockerfile')).toMatch(/^COPY\s+(--\S+\s+)*server\/\s+\.\/server\/\s*$/m);
    });

    it('.dockerignore does not exclude the script', () => {
      const patterns = read('.dockerignore').split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#') && !l.startsWith('!'));
      for (const p of patterns) {
        const rx = new RegExp('^' + p.replace(/^\//, '').replace(/\/$/, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '(/.*)?$');
        for (const file of [SOURCE, CORE]) {
          expect(rx.test(file), `.dockerignore pattern "${p}" would drop ${file}`).toBe(false);
        }
      }
    });
  });
});
