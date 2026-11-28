import { afterEach, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import {
  DEW_HEATER_DEFAULTS, dewHeaterConfigPatchSchema, getDewHeaterConfig, resetDewHeaterConfig, saveDewHeaterConfig,
} from '../../server/lib/seestar/dewHeaterConfig';

const ids = ['dew-cfg-1', 'dew-cfg-2'];

describe('dew heater settings', () => {
  afterEach(() => { for (const id of ids) db.prepare('DELETE FROM dewHeaterSettings WHERE telescopeId = ?').run(id); });

  it('uses the defaults, with the arm-close switch on, until someone saves', () => {
    expect(getDewHeaterConfig(ids[0])).toEqual(DEW_HEATER_DEFAULTS);
    expect(DEW_HEATER_DEFAULTS).toEqual({ onMarginC: 3, offMarginC: 5, lookAheadMin: 45, minOnMin: 30, batteryFloorPercent: 15, offOnArmClose: true });
  });

  it('keeps a saved change for that telescope only, and saves the arm-close switch off', () => {
    saveDewHeaterConfig(ids[0], { lookAheadMin: 60, offOnArmClose: false });
    expect(getDewHeaterConfig(ids[0])).toEqual({ ...DEW_HEATER_DEFAULTS, lookAheadMin: 60, offOnArmClose: false });
    expect(getDewHeaterConfig(ids[1])).toEqual(DEW_HEATER_DEFAULTS);
  });

  it('falls back to defaults for malformed or out-of-range stored values', () => {
    db.prepare('INSERT INTO dewHeaterSettings (telescopeId, config) VALUES (?, ?)').run(ids[0], '{ not json');
    expect(getDewHeaterConfig(ids[0])).toEqual(DEW_HEATER_DEFAULTS);
    db.prepare('UPDATE dewHeaterSettings SET config = ? WHERE telescopeId = ?').run(JSON.stringify({ onMarginC: 99, minOnMin: 45, offOnArmClose: 'no' }), ids[0]);
    expect(getDewHeaterConfig(ids[0])).toEqual({ ...DEW_HEATER_DEFAULTS, minOnMin: 45 });
  });

  it('raises the off margin to stay above the on margin', () => {
    saveDewHeaterConfig(ids[0], { onMarginC: 6 });
    expect(getDewHeaterConfig(ids[0])).toMatchObject({ onMarginC: 6, offMarginC: 7 });
  });

  it('reset drops the row', () => {
    saveDewHeaterConfig(ids[0], { minOnMin: 60 });
    expect(resetDewHeaterConfig(ids[0])).toEqual(DEW_HEATER_DEFAULTS);
    expect(db.prepare('SELECT 1 FROM dewHeaterSettings WHERE telescopeId = ?').get(ids[0])).toBeUndefined();
  });

  it('the patch schema rejects an unknown key and a value out of range', () => {
    expect(dewHeaterConfigPatchSchema.safeParse({ nope: 1 }).success).toBe(false);
    expect(dewHeaterConfigPatchSchema.safeParse({ onMarginC: 99 }).success).toBe(false);
    expect(dewHeaterConfigPatchSchema.safeParse({ onMarginC: 4, offOnArmClose: false }).success).toBe(true);
  });
});
