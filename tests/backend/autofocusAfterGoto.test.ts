import { beforeEach, describe, expect, it } from 'vitest';
import { alwaysAutofocus, shouldAutofocus } from '../../server/lib/seestar/autofocusPolicy';
import { getSettingsData, updateSettingsData } from '../../server/lib/telescopes';

/**
 * A start from the iPhone's plan box (off by default there), the web page's per-browser checkbox or a stale app all said "no autofocus" and
 * left the telescope soft. The setting decides for every client; the per-run flag only matters when the setting is off.
 */
describe('autofocus after going to a target', () => {
  beforeEach(() => { updateSettingsData({ autofocusAfterGoto: true }); });

  it('is on unless turned off', () => {
    expect(getSettingsData().autofocusAfterGoto).toBe(true);
    updateSettingsData({ autofocusAfterGoto: false });
    expect(getSettingsData().autofocusAfterGoto).toBe(false);
  });

  it('focuses even when the client asked for no autofocus, while the setting is on', () => {
    expect(alwaysAutofocus()).toBe(true);
    expect(shouldAutofocus(false)).toBe(true);
    expect(shouldAutofocus(true)).toBe(true);
  });

  it('follows the per-run flag once the setting is off', () => {
    updateSettingsData({ autofocusAfterGoto: false });
    expect(alwaysAutofocus()).toBe(false);
    expect(shouldAutofocus(false)).toBe(false);
    expect(shouldAutofocus(true)).toBe(true);
  });

  it('keeps its value when an update does not mention it', () => {
    updateSettingsData({ autofocusAfterGoto: false });
    updateSettingsData({ minAlt: 25 });
    expect(getSettingsData().autofocusAfterGoto).toBe(false);
  });
});
