import { describe, expect, it } from 'vitest';
import { lightExportName, nameTemplateProblem } from '../../server/lib/library/exportNames';
import { StackingExportSchema } from '../../server/lib/stackingExportSchema';

const facts = {
  object: 'NGC7000', night: '2026-12-01', filter: 'L-eNhance', exposureSec: 300, gain: 100, binning: 1, sensorTempC: -10,
  index: 7, fileName: 'Light_NGC 7000_300.0s_Bin1_gain100_20261201-213000_-10.0C_0007.fit',
};

describe('lightExportName', () => {
  it('fills every token and keeps the extension', () => {
    expect(lightExportName('{object}_{night}_{filter}_{exposure}_{gain}_{bin}_{temp}_{n}', facts))
      .toBe('NGC7000_2026-12-01_L-eNhance_300s_gain100_bin1_-10C_0007.fit');
    expect(lightExportName('{filter}-{name}', facts)).toBe('L-eNhance-Light_NGC_7000_300.0s_Bin1_gain100_20261201-213000_-10.0C_0007.fit');
  });

  it('keeps the file name with no template, and drops what a missing value leaves behind', () => {
    expect(lightExportName(null, facts)).toBe(facts.fileName);
    expect(lightExportName('  ', facts)).toBe(facts.fileName);
    expect(lightExportName('{object}_{gain}_{n}', { ...facts, gain: null })).toBe('NGC7000_0007.fit');
    expect(lightExportName('{filter}_{n}', { ...facts, filter: null })).toBe('NoFilter_0007.fit');
    expect(lightExportName('{object}/{n}', { ...facts, object: 'M 45' })).toBe('M_45_0007.fit');
  });
});

describe('nameTemplateProblem', () => {
  it('needs {n} or {name}, and known tokens', () => {
    expect(nameTemplateProblem('{object}_{n}')).toBeNull();
    expect(nameTemplateProblem('{name}')).toBeNull();
    expect(nameTemplateProblem('{object}_{filter}')).toMatch(/\{n\} or \{name\}/);
    expect(nameTemplateProblem('{object}_{frame}_{n}')).toMatch(/\{frame\}/);
  });
});

describe('the stacking-export body', () => {
  const dates = ['2026-12-01'];
  it('accepts nameTemplate missing, null, blank and set', () => {
    expect(StackingExportSchema.safeParse({ dates }).success).toBe(true);
    expect(StackingExportSchema.safeParse({ dates, nameTemplate: null }).success).toBe(true);
    expect(StackingExportSchema.safeParse({ dates, nameTemplate: '' }).success).toBe(true);
    expect(StackingExportSchema.parse({ dates, nameTemplate: '{object}_{n}' }).nameTemplate).toBe('{object}_{n}');
  });

  it('refuses a template that cannot name each file apart, or is too long', () => {
    const r = StackingExportSchema.safeParse({ dates, nameTemplate: '{object}' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/\{n\} or \{name\}/);
    expect(StackingExportSchema.safeParse({ dates, nameTemplate: `${'x'.repeat(200)}{n}` }).success).toBe(false);
  });
});
