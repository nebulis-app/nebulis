import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { buildFixture, ISS_FIXTURE_PATH } from '../../scripts/gen-iss-fixture';

const MAC_COPY = path.join(__dirname, '..', '..', '..', 'nebulis-apple', 'NebulisDesktop', 'Tests', 'Fixtures', 'Iss', 'local-parity.json');

// The Mac computes ISS passes and transits itself with no server. Its test reads this same file, so a change to server/lib/iss that is
// not followed by `scripts/gen-iss-fixture.ts` fails here, and a Swift copy that differs fails there.
describe('ISS local-parity fixture', () => {
  it('is what the server computes now', () => {
    const recorded = JSON.parse(fs.readFileSync(ISS_FIXTURE_PATH, 'utf8'));
    expect(recorded).toEqual(JSON.parse(JSON.stringify(buildFixture())));
  });

  it('covers visible and daylight passes and a transit of each body', () => {
    const f = buildFixture();
    const passes = f.passes.flatMap(c => c.expected);
    expect(passes.some(p => p.visible)).toBe(true);
    expect(passes.some(p => !p.visible)).toBe(true);
    const bodies = new Set(f.transits.flatMap(c => c.expected.map(t => t.body)));
    expect(bodies).toEqual(new Set(['moon', 'sun']));
  });

  it('is byte-identical in the Mac project when it is checked out beside this one', () => {
    if (!fs.existsSync(path.dirname(MAC_COPY))) return;
    expect(fs.readFileSync(MAC_COPY, 'utf8')).toBe(fs.readFileSync(ISS_FIXTURE_PATH, 'utf8'));
  });
});
