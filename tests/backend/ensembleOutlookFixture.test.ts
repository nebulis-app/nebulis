import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { buildFixture, FIXTURE_PATH } from '../../scripts/gen-ensemble-outlook-fixture';

const MAC_COPY = path.join(__dirname, '..', '..', '..', 'nebulis-apple', 'NebulisDesktop', 'Tests', 'Fixtures', 'EnsembleOutlook', 'outlook.json');

// The Mac app computes this outlook itself with no server. Its test reads this same file, so a change to the scoring here that
// is not followed by `scripts/gen-ensemble-outlook-fixture.ts` fails here, and a Swift copy that differs fails there.
describe('ensemble outlook fixture', () => {
  it('is what the server computes now', () => {
    const recorded = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));
    expect(recorded).toEqual(JSON.parse(JSON.stringify(buildFixture())));
  });

  it('exercises partial coverage, several sites and a window with offsets', () => {
    const { cases } = buildFixture();
    expect(cases).toHaveLength(3);
    const prairieView = cases[0]!.expected;
    expect(prairieView).toHaveLength(15);
    expect(prairieView[0]!.date).toBe('2026-12-04');
    // GEM ends at day 10, so a late night has fewer members than an early one.
    expect(prairieView[14]!.members).toBeLessThan(prairieView[0]!.members);
    expect(prairieView.some(n => n.clearProbability !== null && n.clearProbability > 0 && n.clearProbability < 1)).toBe(true);
  });

  it('is byte-identical in the Mac project when it is checked out beside this one', () => {
    if (!fs.existsSync(path.dirname(MAC_COPY))) return;
    expect(fs.readFileSync(MAC_COPY, 'utf8')).toBe(fs.readFileSync(FIXTURE_PATH, 'utf8'));
  });
});
