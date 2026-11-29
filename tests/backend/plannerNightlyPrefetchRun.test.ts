import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Every collaborator is mocked, so this file touches no DB, disk, or network.
const m = vi.hoisted(() => ({
  getPlannerCatalog: vi.fn(),
  getNightWindow: vi.fn(),
  visibilityWindow: vi.fn(),
  getSettingsData: vi.fn(),
  updateSettingsData: vi.fn(),
  getActiveSite: vi.fn(),
  findCachedMaster: vi.fn(),
  prewarmThumbnails: vi.fn(),
  fovForEntry: vi.fn(),
  prefetchSkyImage: vi.fn(),
  purgeJunkFiles: vi.fn(),
  purgeStaleImportTmp: vi.fn(),
  pruneImportLog: vi.fn(),
  runPostImport: vi.fn(() => ({ foreground: Promise.resolve(), done: Promise.resolve() })),
  pruneSystemLog: vi.fn(),
  refreshForecastCache: vi.fn(),
  checkAndUpdatePacks: vi.fn(),
  observingNightAnchor: vi.fn(),
  // The saved run date: survives a scheduler restart, like the database row it stands for.
  lastRan: { date: null as string | null },
}));

vi.mock('../../server/lib/nightlyState.js', () => ({
  getNightlyLastRanDate: () => m.lastRan.date,
  setNightlyLastRanDate: (date: string) => { m.lastRan.date = date; },
}));

vi.mock('../../server/lib/dsoCatalog.js', () => ({ getPlannerCatalog: m.getPlannerCatalog }));
vi.mock('../../server/lib/astroCalc.js', () => ({ getNightWindow: m.getNightWindow, visibilityWindow: m.visibilityWindow }));
vi.mock('../../server/lib/telescopes.js', () => ({ getSettingsData: m.getSettingsData, updateSettingsData: m.updateSettingsData }));
vi.mock('../../server/lib/observingSites.js', () => ({ getActiveSite: m.getActiveSite }));
vi.mock('../../server/lib/catalogPrefetch.js', () => ({
  findCachedMaster: m.findCachedMaster, prewarmThumbnails: m.prewarmThumbnails, fovForEntry: m.fovForEntry,
}));
vi.mock('../../server/lib/skyImage.js', () => ({ prefetchSkyImage: m.prefetchSkyImage }));
vi.mock('../../server/lib/library/housekeeping.js', () => ({
  purgeJunkFiles: m.purgeJunkFiles, purgeStaleImportTmp: m.purgeStaleImportTmp, pruneImportLog: m.pruneImportLog,
}));
vi.mock('../../server/lib/library/postImport.js', () => ({ runPostImport: m.runPostImport }));
vi.mock('../../server/lib/systemLog.js', () => ({ pruneSystemLog: m.pruneSystemLog }));
vi.mock('../../server/lib/forecastCache.js', () => ({ refreshForecastCache: m.refreshForecastCache }));
vi.mock('../../server/lib/catalogPack/updater.js', () => ({ checkAndUpdatePacks: m.checkAndUpdatePacks }));
vi.mock('../../server/lib/telescopeFiles.js', () => ({ observingNightAnchor: m.observingNightAnchor }));

import {
  runPlannerNightlyPrefetch,
  triggerNightlyMaintenance,
  isNightlyMaintenanceRunning,
  startPlannerNightlyScheduler,
  stopPlannerNightlyScheduler,
} from '../../server/lib/plannerNightlyPrefetch';

const NIGHT = { nightStart: new Date('2026-10-08T20:00:00Z'), nightEnd: new Date('2026-10-09T04:00:00Z') };
// What getNightWindow hands back: the physical times, plus the site's imaging window (the one the prefetch reads).
const NIGHT_WINDOW = { ...NIGHT, imaging: { start: NIGHT.nightStart, end: NIGHT.nightEnd, darkness: 'astronomical' } };
const SITE = { latitude: 40, longitude: -75, minAlt: 20, horizonProfile: null, timezone: 'UTC' };

beforeEach(() => {
  vi.clearAllMocks();
  m.lastRan.date = null;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  m.getActiveSite.mockReturnValue(SITE);
  m.observingNightAnchor.mockReturnValue(new Date('2026-10-08T12:00:00Z'));
  m.getNightWindow.mockReturnValue(NIGHT_WINDOW);
  m.getPlannerCatalog.mockReturnValue([]);
  m.prewarmThumbnails.mockResolvedValue(undefined);
});

afterEach(() => {
  stopPlannerNightlyScheduler();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('runPlannerNightlyPrefetch', () => {
  it('skips without stamping when the site has no coordinates', async () => {
    m.getActiveSite.mockReturnValue({ ...SITE, latitude: null });

    await runPlannerNightlyPrefetch();

    expect(m.getNightWindow).not.toHaveBeenCalled();
    expect(m.updateSettingsData).not.toHaveBeenCalled();
  });

  it('stamps last-run but warms nothing when there is no dark window', async () => {
    m.getNightWindow.mockReturnValue({ nightStart: null, nightEnd: null, imaging: null });

    await runPlannerNightlyPrefetch();

    expect(m.getPlannerCatalog).not.toHaveBeenCalled();
    expect(m.updateSettingsData).toHaveBeenCalledWith({ plannerPrefetchLastRun: expect.any(Number) });
  });

  it("warms for the site's imaging window, not the astronomical night", async () => {
    const start = new Date('2026-10-08T19:30:00Z'), end = new Date('2026-10-09T03:00:00Z');
    m.getNightWindow.mockReturnValue({ ...NIGHT, imaging: { start, end, darkness: 'nautical' } });
    m.getPlannerCatalog.mockReturnValue([{ id: 'M31', ra: 0.7, dec: 41 }]);
    m.visibilityWindow.mockReturnValue({ maxAlt: 80, rises: true });

    await runPlannerNightlyPrefetch();

    expect(m.visibilityWindow).toHaveBeenCalledWith(0.7, 41, 40, -75, start, end, 20, null);
  });

  it('warms only objects that rise above the site minimum altitude', async () => {
    m.getPlannerCatalog.mockReturnValue([
      { id: 'HIGH', ra: 1, dec: 1 }, { id: 'LOW', ra: 2, dec: 2 }, { id: 'NEVER', ra: 3, dec: 3 },
    ]);
    m.visibilityWindow
      .mockReturnValueOnce({ maxAlt: 60, rises: true })
      .mockReturnValueOnce({ maxAlt: 10, rises: true })
      .mockReturnValueOnce({ maxAlt: 60, rises: false });
    m.findCachedMaster.mockReturnValue({ path: '/cache/high.jpg', source: 'dss2' });

    await runPlannerNightlyPrefetch();

    expect(m.prewarmThumbnails).toHaveBeenCalledTimes(1);
    expect(m.prewarmThumbnails).toHaveBeenCalledWith('HIGH', '/cache/high.jpg', 'dss2');
  });

  it('fetches a missing master once and warms it when the fetch succeeds', async () => {
    m.getPlannerCatalog.mockReturnValue([{ id: 'M42', ra: 5.5, dec: -5, majorAxisArcmin: 65 }]);
    m.visibilityWindow.mockReturnValue({ maxAlt: 50, rises: true });
    m.findCachedMaster.mockReturnValueOnce(null).mockReturnValueOnce({ path: '/c/m42.jpg', source: 'dss2' });
    m.fovForEntry.mockReturnValue(2.7);
    m.prefetchSkyImage.mockResolvedValue(true);

    await runPlannerNightlyPrefetch();

    // The field follows the object's size; without it every master came back at the 1 degree default.
    expect(m.fovForEntry).toHaveBeenCalledWith(65);
    expect(m.prefetchSkyImage).toHaveBeenCalledWith('M42', { fov: 2.7 });
    expect(m.prewarmThumbnails).toHaveBeenCalledWith('M42', '/c/m42.jpg', 'dss2');
  });

  it('keeps going after one object throws', async () => {
    m.getPlannerCatalog.mockReturnValue([{ id: 'A', ra: 0, dec: 0 }, { id: 'B', ra: 0, dec: 0 }]);
    m.visibilityWindow.mockReturnValue({ maxAlt: 50, rises: true });
    m.findCachedMaster.mockImplementation((id: string) => {
      if (id === 'A') throw new Error('corrupt cache');
      return { path: '/c/b.jpg', source: 'dss2' };
    });

    await runPlannerNightlyPrefetch();

    expect(m.prewarmThumbnails).toHaveBeenCalledWith('B', '/c/b.jpg', 'dss2');
  });
});

describe('triggerNightlyMaintenance', () => {
  it('runs every task and refuses a second concurrent run', async () => {
    let release!: () => void;
    m.checkAndUpdatePacks.mockReturnValue(new Promise<void>(r => { release = r; }));

    expect(triggerNightlyMaintenance()).toBe(true);
    expect(isNightlyMaintenanceRunning()).toBe(true);
    expect(triggerNightlyMaintenance()).toBe(false);

    release();
    await vi.waitFor(() => expect(isNightlyMaintenanceRunning()).toBe(false));
    expect(m.runPostImport).toHaveBeenCalledWith({ reason: 'nightly' });
    expect(m.pruneSystemLog).toHaveBeenCalledTimes(1);
    expect(m.refreshForecastCache).toHaveBeenCalledTimes(1);
  });

  it('a failing task does not stop the later ones', async () => {
    m.checkAndUpdatePacks.mockRejectedValue(new Error('offline'));
    m.purgeJunkFiles.mockRejectedValue(new Error('EACCES'));

    triggerNightlyMaintenance();
    await vi.waitFor(() => expect(isNightlyMaintenanceRunning()).toBe(false));

    expect(m.refreshForecastCache).toHaveBeenCalledTimes(1);
    expect(m.updateSettingsData).toHaveBeenCalledWith({ nightlyForecastLastRun: expect.any(Number) });
    expect(m.updateSettingsData).not.toHaveBeenCalledWith({ nightlyHousekeepingLastRun: expect.any(Number) });
  });
});

describe('scheduler tick', () => {
  it('does nothing while the master switch is off', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-08T05:00:00Z') });
    m.getSettingsData.mockReturnValue({ nightlyMaintenanceEnabled: false, plannerPrefetchTime: '03:00', timezone: 'UTC' });

    startPlannerNightlyScheduler();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(m.checkAndUpdatePacks).not.toHaveBeenCalled();
  });

  it('runs once when past the target time, and not again the same day', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-08T05:00:00Z') });
    m.getSettingsData.mockReturnValue({ nightlyMaintenanceEnabled: true, plannerPrefetchTime: '03:00', timezone: 'UTC' });

    startPlannerNightlyScheduler();
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(60_000);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(m.checkAndUpdatePacks).toHaveBeenCalledTimes(1);
  });

  it('does not run again after a restart on the day it already ran', async () => {
    // A date no earlier test has run on, so only the saved value can stop it.
    vi.useFakeTimers({ now: new Date('2026-10-12T05:00:00Z') });
    m.getSettingsData.mockReturnValue({ nightlyMaintenanceEnabled: true, plannerPrefetchTime: '03:00', timezone: 'UTC' });
    m.lastRan.date = '2026-10-12';

    startPlannerNightlyScheduler();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(m.checkAndUpdatePacks).not.toHaveBeenCalled();
  });

  it('saves the date once the batch has finished', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-08T05:00:00Z') });
    m.getSettingsData.mockReturnValue({ nightlyMaintenanceEnabled: true, plannerPrefetchTime: '03:00', timezone: 'UTC' });

    startPlannerNightlyScheduler();
    await vi.advanceTimersByTimeAsync(60_000);

    expect(m.lastRan.date).toBe('2026-10-08');
  });
});
