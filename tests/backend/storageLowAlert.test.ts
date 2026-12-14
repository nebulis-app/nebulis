import { beforeEach, describe, expect, it, vi } from 'vitest';

const hasAlertListener = vi.hoisted(() => vi.fn());
const emitAlert = vi.hoisted(() => vi.fn());
const getAllProfiles = vi.hoisted(() => vi.fn());
const telemetry = vi.hoisted(() => vi.fn());
const forecast = vi.hoisted(() => vi.fn());

vi.mock('../../server/lib/alerts/store.js', () => ({ hasAlertListener }));
vi.mock('../../server/lib/alerts/delivery.js', () => ({ emitAlert }));
vi.mock('../../server/lib/telescopes.js', () => ({ getAllProfiles }));
vi.mock('../../server/lib/seestar/scopeLink.js', () => ({ getScopeLink: (host: string) => ({ host }) }));
vi.mock('../../server/lib/seestar/telemetry.js', () => ({ getTelemetry: telemetry }));
vi.mock('../../server/lib/seestar/storageForecast.js', () => ({ storageForecastFor: forecast }));
vi.mock('../../server/lib/seestar/planRunPreflight.js', () => ({ savingVolumeFreeMb: (t: { freeMb: number }) => t.freeMb }));

import { STORAGE_ALERT_MINUTES, _resetStorageLowForTests, decideStorageLow, runStorageLowChecks } from '../../server/lib/alerts/storageLow';
import { formatAlert } from '../../server/lib/alerts/messages';

describe('deciding to warn about storage', () => {
  const limit = STORAGE_ALERT_MINUTES;
  it('warns once when the minutes left reach the limit while imaging', () => {
    const first = decideStorageLow(false, { imaging: true, minutesLeft: limit });
    expect(first).toEqual({ send: true, announced: true });
    expect(decideStorageLow(first.announced, { imaging: true, minutesLeft: limit - 3 })).toEqual({ send: false, announced: true });
  });
  it('does not warn above the limit', () => {
    expect(decideStorageLow(false, { imaging: true, minutesLeft: limit + 1 }).send).toBe(false);
  });
  it('arms again when the person freed room (past twice the limit), not before', () => {
    expect(decideStorageLow(true, { imaging: true, minutesLeft: limit * 2 }).announced).toBe(true);
    expect(decideStorageLow(true, { imaging: true, minutesLeft: limit * 2 + 1 })).toEqual({ send: false, announced: false });
  });
  it('arms again when imaging stops, and says nothing while not imaging', () => {
    expect(decideStorageLow(true, { imaging: false, minutesLeft: 0 })).toEqual({ send: false, announced: false });
    expect(decideStorageLow(false, { imaging: false, minutesLeft: 3 }).send).toBe(false);
  });
  it('keeps what it knew when the telescope did not say', () => {
    expect(decideStorageLow(true, { imaging: true, minutesLeft: null })).toEqual({ send: false, announced: true });
    expect(decideStorageLow(false, { imaging: true, minutesLeft: null })).toEqual({ send: false, announced: false });
  });
});

describe('the storage check', () => {
  beforeEach(() => {
    _resetStorageLowForTests();
    for (const m of [hasAlertListener, emitAlert, getAllProfiles, telemetry, forecast]) m.mockReset();
    hasAlertListener.mockReturnValue(true);
    getAllProfiles.mockReturnValue([
      { id: 's1', name: 'Garden Seestar', kind: 'seestar-s50-pro', hostname: '10.0.0.5' },
      { id: 'd1', name: 'Dwarf', kind: 'dwarf-3', hostname: '10.0.0.6' },
    ]);
  });
  const imaging = (freeMb = 1500) => ({ freeMb, activity: { stack: { exposureSec: 10 } } });

  it('sends one alert per fill, naming the telescope and the minutes', async () => {
    telemetry.mockResolvedValue(imaging(1500));
    forecast.mockReturnValue({ minutesLeft: 4 });
    expect(await runStorageLowChecks()).toBe(1);
    expect(emitAlert.mock.calls[0][0]).toMatchObject({ type: 'storage.low', data: { telescopeName: 'Garden Seestar', minutes: 4 } });
    expect(emitAlert.mock.calls[0][0].data.freeGb).toBeCloseTo(1500 / 1024, 5);
    expect(await runStorageLowChecks()).toBe(0);
    // Only the Seestar is asked: the Dwarf is another brand.
    expect(telemetry).toHaveBeenCalledTimes(2);
  });

  it('costs nothing when no channel or phone wants it', async () => {
    hasAlertListener.mockReturnValue(false);
    expect(await runStorageLowChecks()).toBe(0);
    expect(telemetry).not.toHaveBeenCalled();
  });

  it('says nothing when the telescope is not imaging or cannot be read', async () => {
    telemetry.mockResolvedValue({ freeMb: 1100, activity: { stack: null } });
    forecast.mockReturnValue({ minutesLeft: 1 });
    expect(await runStorageLowChecks()).toBe(0);
    telemetry.mockRejectedValue(new Error('unreachable'));
    expect(await runStorageLowChecks()).toBe(0);
    expect(emitAlert).not.toHaveBeenCalled();
  });
});

describe('the alert text', () => {
  it('names the telescope, the minutes and the free space in every language', () => {
    for (const lang of ['en', 'fr', 'de', 'es', 'nl', 'it', 'pl', 'pt'] as const) {
      const m = formatAlert({ type: 'storage.low', occurredAt: '2026-11-19T03:00:00Z', data: { telescopeName: 'Seestar', minutes: 8, freeGb: 1.8 } }, lang);
      expect(m.title, lang).toContain('Seestar');
      expect(m.body, lang).toContain('8');
      expect(m.body, lang).toContain('1.8');
      expect(m.lead, lang).toBe(m.body);
    }
  });
});
