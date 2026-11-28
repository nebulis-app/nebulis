/**
 * Design rules for selection looks. Selected looks come from components/filters/selection.ts, so a page
 * cannot grow its own. These catch the spellings that used to drift.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SRC = join(__dirname, '../../src');
const files = (dir: string): string[] => readdirSync(dir).flatMap(name => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : path.endsWith('.tsx') ? [path] : [];
});
const sources = files(SRC).map(path => ({ path: relative(SRC, path), text: readFileSync(path, 'utf8') }));
const offenders = (pattern: RegExp) => sources
  .flatMap(({ path, text }) => text.split('\n').flatMap((line, i) => pattern.test(line) ? [`${path}:${i + 1}`] : []));

describe('selected states follow one rule set', () => {
  it('no solid amber fill marks a selected label', () => {
    // A ternary whose chosen branch fills the control with amber and sets text on it.
    const found = offenders(/\?\s*'bg-accent-500 text-white/).map(at => at.replace(/:\d+$/, ''));
    // The one allowed use: the numbered dot of a progress indicator, which marks where you are and selects nothing.
    expect(found.sort()).toEqual([
      'components/ImportStepIndicator.tsx',
      'components/settings/AddTelescopeModal.tsx',
      'components/settings/ArchiveSetupWizard.tsx',
    ]);
  });

  it('underline tabs take their color from tab-active, not from a per-page amber', () => {
    expect(offenders(/'border-accent-500 text-accent-500'/)).toEqual([]);
    for (const path of ['components/observationDetail/ObservationTabs.tsx', 'components/objectMedia/MediaToolbar.tsx', 'components/telescopeControl/ops/OpsTabs.tsx']) {
      expect(sources.find(s => s.path === path)!.text, path).toContain('TAB_ACTIVE');
    }
  });

  it('the neutral selected look is written in one place', () => {
    expect(offenders(/'(chip-selected )?bg-slate-100 text-slate-900( ring-slate-100)?' : 'bg-slate-800 text-white/)).toEqual([]);
  });
});

describe('dropdowns use the shared Select', () => {
  it('no page writes a bare <select>', () => {
    // A native select keeps the browser's look, which Safari draws about 22px tall whatever the padding says.
    // ui/Select.tsx turns that off and draws the input look of design-reference.md section 6.
    const found = offenders(/<select\b/).map(at => at.replace(/:\d+$/, ''));
    expect([...new Set(found)].sort()).toEqual([
      // The primitive itself.
      'components/ui/Select.tsx',
      // Draw their own look with a leading icon (appearance-none plus their own chevron): the Observations
      // toolbar's telescope filter and the glass scope picker on the Calibrations banner.
      'components/observations/ObservationsToolbar.tsx',
      'pages/CalibrationLibrary.tsx',
    ].sort());
  });
});
