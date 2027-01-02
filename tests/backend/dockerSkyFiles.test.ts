import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import { COPIES } from '../../scripts/stellarium-sync.mjs';

const dockerfile = fs.readFileSync(path.join(process.cwd(), 'docker/Dockerfile'), 'utf8');

// COPY of a wildcard that matches a folder copies what is inside it, not the folder. The sky's vendored files were
// unpacked into scripts/ that way, the download step could not find them, and the image shipped a blank Sky map.
describe("the Docker build has the Sky map's files", () => {
  it('copies the vendored folder as a folder, and no wildcard matches it', () => {
    expect(dockerfile).toMatch(/^COPY scripts\/stellarium-vendor\/ \.\/scripts\/stellarium-vendor\/$/m);
    expect(dockerfile).toMatch(/^COPY scripts\/stellarium-\*\.\* \.\/scripts\/$/m);
    expect(dockerfile).not.toMatch(/^COPY scripts\/stellarium-\* /m);
  });

  // The step that writes embed.html skips, quietly, unless every source it copies is there.
  it('copies the sources that live outside scripts/', () => {
    const outside = (COPIES as [string, string][]).map(([source]) => source).filter(source => source.startsWith('../'));
    for (const source of outside) {
      expect(dockerfile).toMatch(new RegExp(`^COPY ${source.slice(3)} \\./$`, 'm'));
    }
    expect(outside.length).toBeGreaterThan(0);
  });
});
