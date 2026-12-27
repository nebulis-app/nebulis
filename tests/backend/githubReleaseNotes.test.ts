import { describe, it, expect } from 'vitest';
// @ts-expect-error plain .mjs release script helper, no types
import { githubReleaseNotes } from '../../scripts/github-release-notes.mjs';

const changelog = `# Changelog
## Unreleased
### New
- **Something:** new.

## 2.3.4 (345) - December 12th, 2026
- **Old:** old.
`;
const manifest = { latest: { build: 350, artifacts: { 'win-x64': { url: 'https://x/nebulis-2.4.0-build350-win.exe' } } } };
const base = { changelog, version: '2.4.0', build: 350, manifest, beta: true };

describe('beta pre-release notes', () => {
  it('names the Docker tags, this build installers and the unreleased changes', () => {
    const notes = githubReleaseNotes(base);
    expect(notes).toContain('ghcr.io/nebulis-app/nebulis:beta');
    expect(notes).toContain('ghcr.io/nebulis-app/nebulis:2.4.0-beta');
    expect(notes).toContain('[nebulis-2.4.0-build350-win.exe](https://x/nebulis-2.4.0-build350-win.exe)');
    expect(notes).toContain('- **Something:** new.');
    expect(notes).not.toContain('- **Old:** old.');
  });

  it('links no installers from another build', () => {
    expect(githubReleaseNotes({ ...base, build: 351 })).not.toContain('.exe');
  });

  it('works without a manifest or an Unreleased section', () => {
    const notes = githubReleaseNotes({ ...base, manifest: null, changelog: '# Changelog\n## 2.3.4\n- old\n' });
    expect(notes).toContain('nebulis:beta');
    expect(notes).not.toContain('.exe');
    expect(notes).not.toContain('## What changed');
  });

  it('uses the section of the version itself when it is no longer called Unreleased', () => {
    const named = changelog.replace('## Unreleased', '## 2.4.0 (350) - December 24th, 2026');
    const notes = githubReleaseNotes({ ...base, changelog: named });
    expect(notes).toContain('- **Something:** new.');
    expect(notes).not.toContain('- **Old:** old.');
  });
});

describe('stable release notes', () => {
  const stable = { ...base, version: '2.3.4', build: 345, beta: false, manifest: { latest: { build: 345, artifacts: {
    'win-x64': { url: 'https://downloads.nebulis.app/latest/nebulis-2.3.4-build345-win.exe', sha256: 'abc123' },
  } } } };

  it('lists the changes and links the copy of the installer that is kept', () => {
    const notes = githubReleaseNotes(stable);
    expect(notes).toContain('- **Old:** old.');
    expect(notes).toContain('https://downloads.nebulis.app/versions/2.3.4/nebulis-2.3.4-build345-win.exe');
    expect(notes).not.toContain('/latest/');
    expect(notes).toContain('abc123');
    expect(notes.indexOf('win.exe')).toBeLessThan(notes.indexOf('## What changed'));
    expect(notes.indexOf('abc123')).toBeGreaterThan(notes.indexOf('- **Old:** old.'));
    expect(notes).toContain('ghcr.io/nebulis-app/nebulis:2.3.4');
    expect(notes).not.toContain('Test build');
    expect(notes).not.toContain(':beta');
  });
});
