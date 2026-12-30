import { describe, expect, it } from 'vitest';
import * as client from '../../src/lib/exportNames';
import * as server from '../../server/lib/library/exportNames';

const base = {
  object: 'NGC7000', night: '2026-12-01', filter: 'L-eNhance', exposureSec: 300, gain: 100, binning: 1, sensorTempC: -10,
  index: 7, fileName: 'Light_NGC 7000_300.0s_0007.fit',
};
const cases: [string | null, Partial<typeof base>][] = [
  ['{object}_{night}_{filter}_{exposure}_{gain}_{bin}_{temp}_{n}', {}],
  ['{filter}-{name}', {}],
  ['{object}_{gain}_{n}', { gain: null }],
  ['{filter}_{n}', { filter: null }],
  ['{object}/{n}', { object: 'M 45' }],
  ['{exposure}_{n}', { exposureSec: 0.5 }],
  [null, {}],
];

describe('the browser names files as the server does', () => {
  it.each(cases)('%s', (template, change) => {
    expect(client.lightExportName(template, { ...base, ...change })).toBe(server.lightExportName(template, { ...base, ...change }));
  });

  it('refuses the same templates', () => {
    for (const t of ['{object}_{n}', '{name}', '{object}', '{object}_{frame}_{n}', `${'x'.repeat(201)}{n}`]) {
      expect(client.nameTemplateProblem(t)).toBe(server.nameTemplateProblem(t));
    }
    expect(client.NAME_TOKENS).toEqual(server.NAME_TOKENS);
  });
});
