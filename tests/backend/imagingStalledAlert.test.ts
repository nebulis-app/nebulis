import { beforeEach, describe, expect, it, vi } from 'vitest';

const hasAlertListener = vi.hoisted(() => vi.fn());
const emitAlert = vi.hoisted(() => vi.fn());
const getAllProfiles = vi.hoisted(() => vi.fn());
const getShareReading = vi.hoisted(() => vi.fn());
const telemetry = vi.hoisted(() => vi.fn());

vi.mock('../../server/lib/alerts/store.js', () => ({ hasAlertListener }));
vi.mock('../../server/lib/alerts/delivery.js', () => ({ emitAlert }));
vi.mock('../../server/lib/telescopes.js', () => ({ getAllProfiles }));
// A site in Iowa: without a known zone the alert rightly carries no clock time.
vi.mock('../../server/lib/siteTimeZone.js', () => ({ activeKnownTimeZone: () => 'America/Chicago' }));
vi.mock('../../server/lib/seestar/scopeLink.js', () => ({ getScopeLink: (host: string) => ({ host }) }));
vi.mock('../../server/lib/seestar/telemetry.js', () => ({ getTelemetry: telemetry }));
const nativeRun = vi.hoisted(() => ({ state: { running: false, startedAt: null as string | null } }));
vi.mock('../../server/lib/seestar/native/imagingService.js', () => ({ nativeImagingState: () => nativeRun.state }));
vi.mock('../../server/lib/seestar/nowImaging.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/seestar/nowImaging.js')>();
  return { ...real, getShareReading };
});

import { _resetImagingStalledForTests, decideStalled, runImagingStalledChecks } from '../../server/lib/alerts/imagingStalled';
import { stalledSinceS, stallAfterS, type ShareReading } from '../../server/lib/seestar/nowImaging';
import { formatAlert } from '../../server/lib/alerts/messages';

const NOW = Date.parse('2026-10-29T03:00:00Z');
const reading = (agoS: number, over: Partial<ShareReading> = {}, exposureS: number | null = 30): ShareReading => ({
  imaging: agoS <= 150, folder: 'NGC 925_sub', target: 'NGC 925', frames: [],
  session: { frames: 80, integrationS: 2400, exposureS, filter: 'IRCUT', lastFrameAt: new Date(NOW - agoS * 1000).toISOString(), secondsSinceLastFrame: agoS },
  ...over,
});

describe('when a quiet capture counts as stalled', () => {
  it('waits five minutes, or four exposures when those are longer', () => {
    expect(stallAfterS(30)).toBe(300);
    expect(stallAfterS(120)).toBe(480);
    expect(stallAfterS(null)).toBe(300);
  });

  it('is not stalled while frames arrive, between frames, or when nothing was written lately', () => {
    expect(stalledSinceS(reading(20), NOW)).toBeNull();
    expect(stalledSinceS(reading(200), NOW)).toBeNull();
    expect(stalledSinceS(reading(299), NOW)).toBeNull();
    expect(stalledSinceS(null, NOW)).toBeNull();
  });

  it('is stalled from five minutes, and over (not stalled) after 45', () => {
    expect(stalledSinceS(reading(301), NOW)).toBe(301);
    expect(stalledSinceS(reading(40 * 60), NOW)).toBe(2400);
    expect(stalledSinceS(reading(50 * 60), NOW)).toBeNull();
  });
});

describe('deciding to alert', () => {
  const fresh = { sawFrames: false, announced: false };

  it('alerts once after frames were seen and then stopped', () => {
    const busy = decideStalled(fresh, reading(10), false, NOW);
    expect(busy).toMatchObject({ send: false, state: { sawFrames: true, announced: false } });
    const stalled = decideStalled(busy.state, reading(400), false, NOW);
    expect(stalled).toMatchObject({ send: true, sinceS: 400 });
    expect(decideStalled(stalled.state, reading(460), false, NOW).send).toBe(false);
  });

  it('can alert again after frames came back', () => {
    let state = decideStalled(fresh, reading(10), false, NOW).state;
    state = decideStalled(state, reading(400), false, NOW).state;
    state = decideStalled(state, reading(10), false, NOW).state;
    expect(decideStalled(state, reading(400), false, NOW).send).toBe(true);
  });

  it('does not alert for a telescope that was parked, or that had never been seen capturing', () => {
    const seen = decideStalled(fresh, reading(10), false, NOW).state;
    expect(decideStalled(seen, reading(400), true, NOW).send).toBe(false);
    expect(decideStalled(fresh, reading(400), false, NOW).send).toBe(false);
  });
});

describe('the check', () => {
  const profile = { id: 'scope-1', name: 'Garden Seestar', kind: 'seestar-s50-pro', hostname: 'seestar.local' };
  beforeEach(() => {
    _resetImagingStalledForTests();
    hasAlertListener.mockReset(); emitAlert.mockReset(); getAllProfiles.mockReset(); getShareReading.mockReset(); telemetry.mockReset();
    nativeRun.state = { running: false, startedAt: null };
    hasAlertListener.mockReturnValue(true);
    getAllProfiles.mockReturnValue([profile, { id: 'dwarf', name: 'Dwarf', kind: 'dwarf-3', hostname: '192.168.1.20' }]);
    telemetry.mockResolvedValue({ mount: { armClosed: false } });
  });

  it('does no work at all when nothing is set to receive the event', async () => {
    hasAlertListener.mockReturnValue(false);
    expect(await runImagingStalledChecks(NOW)).toBe(0);
    expect(getShareReading).not.toHaveBeenCalled();
  });

  it('sends one alert for the stall, with the target, minutes and frames, and ignores other kinds of telescope', async () => {
    getShareReading.mockResolvedValueOnce(reading(10));
    await runImagingStalledChecks(NOW);
    getShareReading.mockResolvedValue(reading(420));
    expect(await runImagingStalledChecks(NOW + 1000)).toBe(1);
    expect(emitAlert).toHaveBeenCalledTimes(1);
    expect(emitAlert.mock.calls[0][0]).toMatchObject({
      type: 'imaging.stalled', data: { telescopeName: 'Garden Seestar', target: 'NGC 925', minutes: 7, frames: 80, timeZone: 'America/Chicago' },
    });
    // Asked only for the one Seestar: the Dwarf is another brand.
    expect(getShareReading).toHaveBeenCalledTimes(2);
    // The same stall is not announced twice.
    expect(await runImagingStalledChecks(NOW + 60_000)).toBe(0);
  });

  it('says nothing when the mount is parked or the share cannot be read', async () => {
    getShareReading.mockResolvedValueOnce(reading(10));
    await runImagingStalledChecks(NOW);
    telemetry.mockResolvedValue({ mount: { armClosed: true } });
    getShareReading.mockResolvedValue(reading(420));
    expect(await runImagingStalledChecks(NOW + 1000)).toBe(0);
    getShareReading.mockRejectedValue(new Error('unreachable'));
    expect(await runImagingStalledChecks(NOW + 2000)).toBe(0);
  });

  it('says nothing about a run that has only just started, whatever the last run left behind', async () => {
    getShareReading.mockResolvedValueOnce(reading(10));
    await runImagingStalledChecks(NOW);
    getShareReading.mockResolvedValue(reading(720));
    nativeRun.state = { running: true, startedAt: new Date(NOW - 75_000).toISOString() };
    expect(await runImagingStalledChecks(NOW + 1000)).toBe(0);
  });
});

describe('the alert text', () => {
  it('names the target, when it stopped and its frames in every language', () => {
    for (const lang of ['en', 'fr', 'de', 'es', 'nl', 'it', 'pl', 'pt'] as const) {
      const m = formatAlert({ type: 'imaging.stalled', occurredAt: '2026-10-29T03:00:00Z', data: { telescopeName: 'Seestar', target: 'NGC 925', minutes: 7, frames: 80, timeZone: 'America/Chicago' } }, lang);
      expect(m.title, lang).toContain('NGC 925');
      expect(m.title, lang).toContain('21:53');
      expect(m.body, lang).toContain('80');
    }
  });
});
