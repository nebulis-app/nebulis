import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs release script helper, no types
import { betaReleaseNotes } from '../../scripts/beta-release-notes.mjs';

const changelog = `# Changelog
## Unreleased
### New
- **Something:** new.

## 2.3.4 (345) - December 12th, 2026
- **Old:** old.
`;
const manifest = { latest: { build: 350, artifacts: { 'win-x64': { url: 'https://x/nebulis-2.4.0-build350-win.exe' } } } };
const base = { changelog, version: '2.4.0', build: 350, manifest };

describe('beta pre-release notes', () => {
  it('names the Docker tags, this build installers and the unreleased changes', () => {
    const notes = betaReleaseNotes(base);
    expect(notes).toContain('ghcr.io/nebulis-app/nebulis:beta');
    expect(notes).toContain('ghcr.io/nebulis-app/nebulis:2.4.0-beta');
    expect(notes).toContain('[nebulis-2.4.0-build350-win.exe](https://x/nebulis-2.4.0-build350-win.exe)');
    expect(notes).toContain('- **Something:** new.');
    expect(notes).not.toContain('- **Old:** old.');
  });

  it('links no installers from another build', () => {
    expect(betaReleaseNotes({ ...base, build: 351 })).not.toContain('## Installers');
  });

  it('works without a manifest or an Unreleased section', () => {
    const notes = betaReleaseNotes({ ...base, manifest: null, changelog: '# Changelog\n## 2.3.4\n- old\n' });
    expect(notes).toContain('nebulis:beta');
    expect(notes).not.toContain('## Installers');
    expect(notes).not.toContain('## Changes');
  });
});
