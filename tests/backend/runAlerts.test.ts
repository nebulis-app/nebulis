import { beforeEach, describe, expect, it, vi } from 'vitest';

const hasAlertListener = vi.hoisted(() => vi.fn());
const emitAlert = vi.hoisted(() => vi.fn());
const getAllProfiles = vi.hoisted(() => vi.fn());
const telemetry = vi.hoisted(() => vi.fn());
const forecastHours = vi.hoisted(() => vi.fn());
const getActiveSite = vi.hoisted(() => vi.fn());

vi.mock('../../server/lib/alerts/store.js', () => ({ hasAlertListener }));
vi.mock('../../server/lib/alerts/delivery.js', () => ({ emitAlert }));
vi.mock('../../server/lib/forecastHours.js', () => ({ forecastHours }));
vi.mock('../../server/lib/telescopes.js', () => ({ getAllProfiles }));
vi.mock('../../server/lib/observingSites.js', () => ({ getActiveSite }));
vi.mock('../../server/lib/seestar/scopeLink.js', () => ({ getScopeLink: (host: string) => ({ host }) }));
vi.mock('../../server/lib/seestar/telemetry.js', () => ({ getTelemetry: telemetry }));

import {
  _resetRunAlertsForTests, decideBatteryLow, decideCloudsArriving, decideFramesDropping, hoursAround, runRunAlertChecks,
} from '../../server/lib/alerts/runAlerts';
import { formatAlert } from '../../server/lib/alerts/messages';

describe('low battery', () => {
  it('warns once at 20% or less while imaging and not charging', () => {
    const first = decideBatteryLow(false, { imaging: true, percent: 20, charging: false });
    expect(first).toEqual({ send: true, announced: true });
    expect(decideBatteryLow(true, { imaging: true, percent: 15, charging: false }).send).toBe(false);
  });
  it('does not warn while charging, above 20%, or when not imaging', () => {
    expect(decideBatteryLow(false, { imaging: true, percent: 10, charging: true }).send).toBe(false);
    expect(decideBatteryLow(false, { imaging: true, percent: 21, charging: false }).send).toBe(false);
    expect(decideBatteryLow(false, { imaging: false, percent: 5, charging: false }).send).toBe(false);
  });
  it('arms again after it is plugged in or climbs past 30%', () => {
    expect(decideBatteryLow(true, { imaging: true, percent: 12, charging: true }).announced).toBe(false);
    expect(decideBatteryLow(true, { imaging: true, percent: 25, charging: false }).announced).toBe(true);
    expect(decideBatteryLow(true, { imaging: true, percent: 31, charging: false }).announced).toBe(false);
  });
  it('keeps what it knew when the reading is missing', () => {
    expect(decideBatteryLow(true, { imaging: true, percent: null, charging: null })).toEqual({ send: false, announced: true });
  });
});

describe('frames dropping', () => {
  it('needs at least 30 frames, then warns once at 40% or more', () => {
    expect(decideFramesDropping(false, { imaging: true, stacked: 10, dropped: 15 }).send).toBe(false);
    expect(decideFramesDropping(false, { imaging: true, stacked: 60, dropped: 40 })).toEqual({ send: true, announced: true });
    expect(decideFramesDropping(true, { imaging: true, stacked: 60, dropped: 80 }).send).toBe(false);
  });
  it('does not warn below 40%, and arms again under 25%', () => {
    expect(decideFramesDropping(false, { imaging: true, stacked: 70, dropped: 30 }).send).toBe(false);
    expect(decideFramesDropping(true, { imaging: true, stacked: 80, dropped: 20 }).announced).toBe(false);
    expect(decideFramesDropping(true, { imaging: true, stacked: 65, dropped: 35 }).announced).toBe(true);
  });
  it('is the IC447 night: 101 kept and 131 thrown away warns', () => {
    expect(decideFramesDropping(false, { imaging: true, stacked: 101, dropped: 131 }).send).toBe(true);
  });
  it('arms again when imaging stops', () => {
    expect(decideFramesDropping(true, { imaging: false, stacked: 0, dropped: 0 })).toEqual({ send: false, announced: false });
  });
});

describe('clouds arriving', () => {
  it('warns once when the next hour is 70% or more and this hour is under 50%', () => {
    expect(decideCloudsArriving(false, { imaging: true, nowPercent: 20, soonPercent: 85 })).toEqual({ send: true, announced: true });
    expect(decideCloudsArriving(true, { imaging: true, nowPercent: 30, soonPercent: 90 }).send).toBe(false);
  });
  it('says nothing when it is already cloudy, or the next hour is only partly cloudy', () => {
    expect(decideCloudsArriving(false, { imaging: true, nowPercent: 60, soonPercent: 90 }).send).toBe(false);
    expect(decideCloudsArriving(false, { imaging: true, nowPercent: 10, soonPercent: 60 }).send).toBe(false);
  });
  it('arms again when the hours ahead clear, or imaging stops', () => {
    expect(decideCloudsArriving(true, { imaging: true, nowPercent: 20, soonPercent: 30 }).announced).toBe(false);
    expect(decideCloudsArriving(true, { imaging: false, nowPercent: 20, soonPercent: 90 }).announced).toBe(false);
  });
});

describe('hoursAround', () => {
  const hours = [0, 1, 2].map(i => ({ time: `2026-11-20T0${i}:00:00.000Z`, cloudCover: i * 30 }));
  it('finds the hour that holds the time and the one after it', () => {
    expect(hoursAround(hours, Date.parse('2026-11-20T00:30:00Z'))).toEqual({ now: hours[0], next: hours[1] });
  });
  it('is null when the forecast does not reach past the time', () => {
    expect(hoursAround(hours, Date.parse('2026-11-20T02:30:00Z'))).toBeNull();
    expect(hoursAround(hours, Date.parse('2026-11-19T20:00:00Z'))).toBeNull();
  });
});

describe('the check', () => {
  const NOW = Date.parse('2026-11-20T00:30:00Z');
  beforeEach(() => {
    _resetRunAlertsForTests();
    for (const m of [hasAlertListener, emitAlert, getAllProfiles, telemetry, forecastHours, getActiveSite]) m.mockReset();
    hasAlertListener.mockReturnValue(true);
    getAllProfiles.mockReturnValue([{ id: 's1', name: 'Garden Seestar', kind: 'seestar-s50-pro', hostname: '10.0.0.5' }, { id: 'd1', name: 'Dwarf', kind: 'dwarf-3', hostname: '10.0.0.6' }]);
    getActiveSite.mockReturnValue({ name: 'Backyard', latitude: 36, longitude: -87, timezone: 'America/Chicago' });
    forecastHours.mockResolvedValue([{ time: '2026-11-20T00:00:00.000Z', cloudCover: 10 }, { time: '2026-11-20T01:00:00.000Z', cloudCover: 90 }]);
  });
  const reading = (over: Record<string, unknown> = {}) => ({
    power: { batteryPercent: 15, charging: false, minutesLeft: 40 },
    activity: { stack: { target: 'IC 447', stackedFrames: 50, droppedFrames: 50 } },
    ...over,
  });

  it('sends each alert once, naming the telescope, and only for the Seestar', async () => {
    telemetry.mockResolvedValue(reading());
    expect(await runRunAlertChecks(NOW)).toBe(3);
    const types = emitAlert.mock.calls.map(c => c[0].type).sort();
    expect(types).toEqual(['battery.low', 'clouds.arriving', 'frames.dropping']);
    expect(emitAlert.mock.calls.find(c => c[0].type === 'battery.low')![0].data).toMatchObject({ telescopeName: 'Garden Seestar', percent: 15, minutesLeft: 40 });
    expect(emitAlert.mock.calls.find(c => c[0].type === 'frames.dropping')![0].data).toMatchObject({ target: 'IC 447', dropped: 50, total: 100, percent: 50, dawn: false });
    expect(emitAlert.mock.calls.find(c => c[0].type === 'clouds.arriving')![0].data).toMatchObject({ siteName: 'Backyard', percent: 90 });
    expect(await runRunAlertChecks(NOW + 60_000)).toBe(0);
    expect(telemetry).toHaveBeenCalledTimes(2);
  });

  it('puts frames dropped after dawn down to the light', async () => {
    telemetry.mockResolvedValue(reading());
    await runRunAlertChecks(Date.parse('2026-11-20T12:20:00Z')); // 6:20 AM, half an hour before sunrise
    expect(emitAlert.mock.calls.find(c => c[0].type === 'frames.dropping')![0].data).toMatchObject({ dawn: true });
  });

  it('costs nothing when no channel or phone wants any of them', async () => {
    hasAlertListener.mockReturnValue(false);
    expect(await runRunAlertChecks(NOW)).toBe(0);
    expect(telemetry).not.toHaveBeenCalled();
  });

  it('sends only the events someone listens to', async () => {
    hasAlertListener.mockImplementation((type: string) => type === 'battery.low');
    telemetry.mockResolvedValue(reading());
    expect(await runRunAlertChecks(NOW)).toBe(1);
    expect(forecastHours).not.toHaveBeenCalled();
  });

  it('says nothing when the telescope is not imaging or cannot be read', async () => {
    telemetry.mockResolvedValue(reading({ activity: { stack: null } }));
    expect(await runRunAlertChecks(NOW)).toBe(0);
    telemetry.mockRejectedValue(new Error('unreachable'));
    expect(await runRunAlertChecks(NOW + 60_000)).toBe(0);
  });

  it('survives a forecast that cannot be had', async () => {
    forecastHours.mockRejectedValue(new Error('offline'));
    telemetry.mockResolvedValue(reading());
    expect(await runRunAlertChecks(NOW)).toBe(2);
  });
});

describe('the alert text', () => {
  it('names what it is about, in every language', () => {
    for (const lang of ['en', 'fr', 'de', 'es', 'nl', 'it', 'pl', 'pt'] as const) {
      const battery = formatAlert({ type: 'battery.low', occurredAt: '2026-11-20T00:30:00Z', data: { telescopeName: 'Seestar', percent: 18, minutesLeft: 25, timeZone: 'America/Chicago' } }, lang);
      expect(battery.title, lang).toContain('Seestar');
      expect(battery.title, lang).toContain('18');
      expect(battery.body, lang).toContain('18:55');
      const frames = formatAlert({ type: 'frames.dropping', occurredAt: '', data: { telescopeName: 'Seestar', target: 'IC 447', dropped: 131, total: 232, percent: 56, dawn: false } }, lang);
      expect(frames.title, lang).toContain('IC 447');
      expect(frames.body, lang).toContain('131');
      const dawn = formatAlert({ type: 'frames.dropping', occurredAt: '', data: { telescopeName: 'Seestar', target: 'IC 447', dropped: 131, total: 232, percent: 56, dawn: true } }, lang);
      expect(dawn.body, lang).toContain('131');
      expect(dawn.body, lang).not.toBe(frames.body);
      const clouds = formatAlert({ type: 'clouds.arriving', occurredAt: '', data: { telescopeName: 'Seestar', siteName: 'Backyard', percent: 90, from: '2026-11-20T01:00:00.000Z', timeZone: 'America/Chicago' } }, lang);
      expect(clouds.title, lang).toContain('19:00');
      expect(clouds.body, lang).toContain('90');
    }
  });
  it('does not name "null" when the target is unknown', () => {
    const m = formatAlert({ type: 'frames.dropping', occurredAt: '', data: { telescopeName: 'Seestar', target: null, dropped: 40, total: 100, percent: 40, dawn: false } }, 'en');
    expect(m.title).not.toContain('null');
  });
});
