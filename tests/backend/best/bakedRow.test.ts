/** What the standalone apps read from each row of their built-in object list to rank it as the server does. */
import { describe, it, expect, vi } from 'vitest';

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  _fs.mkdirSync(`${process.cwd()}/.test-tmp`, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(`${process.cwd()}/.test-tmp/nebulis-baked-`);
});

import { plannerRow } from '../../../server/lib/catalogData/build';
import { getById, getPlannerCatalog } from '../../../server/lib/dsoCatalog';
import { hoursClass, neededHours } from '../../../server/lib/best/neededHours';
import { isNeverOffered, worthTier } from '../../../server/lib/best/worth';
import { WORTH_TIERS } from '../../../server/lib/best/constants';

describe('the baked row', () => {
  it('keeps the earlier positions and adds the ranking facts after them', () => {
    const e = getById('M42')!;
    const row = plannerRow(e);
    expect(row).toHaveLength(15);
    expect(row[13]).toBeDefined();
    const [broad, narrow, factor, known, tier, never] = row[14] as number[];
    expect(broad).toBe(hoursClass(e, false).brightness);
    expect(narrow).toBe(hoursClass(e, true).brightness);
    expect(factor).toBe(hoursClass(e, false).factor);
    expect(known).toBe(1);
    expect(WORTH_TIERS[tier!]).toBe(worthTier(e));
    expect(never).toBe(0);
  });

  it('holds enough to work out the needed hours of every object', () => {
    for (const e of getPlannerCatalog()) {
      for (const narrowband of [false, true]) {
        const c = hoursClass(e, narrowband);
        expect(neededHours(e, { bortle: 4, narrowband, quality: 'clean' }).hours)
          .toBe(Math.round(Math.max(1, Math.min(40, [2, 4, 8, 14][c.brightness]! * c.factor)) * 2) / 2);
      }
    }
    expect(isNeverOffered(getById('M40') ?? getPlannerCatalog()[0]!)).toBe(Boolean((plannerRow(getById('M40')!)[14] as number[])[5]));
  });
});
