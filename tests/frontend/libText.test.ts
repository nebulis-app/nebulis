// @vitest-environment jsdom
/** Text and dates written outside components follow the language chosen in Nebulis, not English or the browser's. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadLanguage } from '../../src/i18n';
import { skipReasonText } from '../../src/lib/libText';
import { hostAddressError } from '../../src/lib/hostAddress';
import { shareNameError } from '../../src/lib/shareName';
import { formatInterval, formatRelativeTime } from '../../src/lib/timeFormat';
import { formatObservationDate } from '../../src/lib/observationDisplay';
import { TELESCOPE_PRESETS } from '../../src/lib/telescopePresets';
import { errorMessage } from '../../src/lib/api/client';

describe('library text in German', () => {
  beforeAll(async () => { expect(await loadLanguage('de')).toBe(true); });
  afterAll(async () => { await loadLanguage('en'); });

  it('words validation, times, presets and skip reasons', () => {
    expect(hostAddressError('10.0.1.5/SeeStar')).toBe('Die Adresse darf keinen Schrägstrich enthalten. Trage hier "10.0.1.5" und im Feld SMB-Freigabename "SeeStar" ein.');
    expect(shareNameError('smb://nas')).toContain('smb://-URL');
    expect(formatRelativeTime(new Date().toISOString())).toBe('gerade eben');
    expect(formatInterval(2880)).toBe('2 Tage');
    expect(TELESCOPE_PRESETS['seestar-s50'].shareHelp?.headline).toBe('Lass hier "EMMC Images" stehen.');
    expect(skipReasonText({ reason: 'deleted-session', label: 'x' })).toMatch(/^Dateien aus Sitzungen/);
    expect(skipReasonText({ reason: 'newer-than-this-page', label: 'server wording' })).toBe('server wording');
  });

  it('writes dates in German whatever the browser speaks', () => {
    expect(formatObservationDate('2026-12-25')).toBe('25. Dez. 2026');
  });

  it('translates a server error that has a code', () => {
    expect(errorMessage({ error: { code: 'NOT_ASIAIR', message: 'This telescope is not an ASIAIR' } }, '')).toBe('Dieses Teleskop ist kein ASIAIR.');
  });
});
