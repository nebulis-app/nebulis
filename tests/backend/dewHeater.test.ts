import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ForecastHour } from '../../server/lib/forecastCache.js';

const forecastHours = vi.hoisted(() => vi.fn());
const getActiveSite = vi.hoisted(() => vi.fn());
const setDewHeater = vi.hoisted(() => vi.fn());
const getTelemetry = vi.hoisted(() => vi.fn());
const nativeImagingState = vi.hoisted(() => vi.fn());
const readRunningPlan = vi.hoisted(() => vi.fn());

vi.mock('../../server/lib/forecastHours.js', () => ({ forecastHours }));
vi.mock('../../server/lib/observingSites.js', () => ({ getActiveSite }));
vi.mock('../../server/lib/seestar/scopeControl.js', async importOriginal => ({ ...(await importOriginal<object>()), setDewHeater }));
vi.mock('../../server/lib/seestar/telemetry.js', async importOriginal => ({ ...(await importOriginal<object>()), getTelemetry }));
vi.mock('../../server/lib/seestar/native/imagingService.js', () => ({ nativeImagingState }));
vi.mock('../../server/lib/seestar/native/planHandoff.js', async importOriginal => ({ ...(await importOriginal<object>()), readRunningPlan }));

import { dewHeaterState, resetDewHeaters, startDewHeater, stopDewHeater } from '../../server/lib/seestar/dewHeater.js';
import { DEW_HEATER_DEFAULTS } from '../../server/lib/seestar/dewHeaterConfig.js';

const ID = 'dew-guard-1';
const link = {} as never;
const T0 = Date.parse('2026-11-19T03:00:00Z');
const HOUR = 3_600_000;
const TICK = 300_000;

/** A flat forecast from 02:00 to 12:00 UTC: clear, calm, the given air temperature and dew point. */
function flat(temperature: number, dewPoint: number, humidity = 70): ForecastHour[] {
  return Array.from({ length: 11 }, (_, i) => ({
    time: new Date(T0 - HOUR + i * HOUR).toISOString(), cloudCover: 0, cloudCoverLow: 0, cloudCoverMid: 0, cloudCoverHigh: 0, seeing: null, transparency: null,
    humidity, temperature, dewPoint, wind: 0, visibility: null, precipProb: 0, jetStream: null, cape: null,
  }));
}

let heater: boolean;
let battery: { batteryPercent: number | null; charging: boolean | null };
const telemetry = () => ({ settings: [{ key: 'heater_enable', value: heater }], power: battery });
const tick = (n = 1) => vi.advanceTimersByTimeAsync(TICK * n);

describe('dew heater guard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    heater = false;
    battery = { batteryPercent: 80, charging: false };
    for (const m of [forecastHours, getActiveSite, setDewHeater, getTelemetry, nativeImagingState, readRunningPlan]) m.mockReset();
    getActiveSite.mockReturnValue({ latitude: 41, longitude: -91 });
    forecastHours.mockResolvedValue(flat(9, 5)); // margin 1
    getTelemetry.mockImplementation(async () => telemetry());
    nativeImagingState.mockReturnValue({ running: true });
    readRunningPlan.mockResolvedValue(null);
    setDewHeater.mockImplementation(async (_l: unknown, on: boolean) => { heater = on; });
  });
  afterEach(() => { resetDewHeaters(); vi.useRealTimers(); });

  it('turns the heater on at 75 percent when the margin is 1 degree', async () => {
    startDewHeater(ID, link);
    await tick(0);
    expect(setDewHeater).toHaveBeenCalledWith(link, true, 75);
    expect(dewHeaterState(ID)).toMatchObject({ enabled: true, phase: 'watching', heaterOn: true, ownedByGuard: true, reason: 'margin' });
  });

  it('turns it on for a humid night with a wide margin', async () => {
    forecastHours.mockResolvedValue(flat(15, 5, 93));
    startDewHeater(ID, link);
    await tick(0);
    expect(setDewHeater).toHaveBeenCalledWith(link, true, 50);
  });

  it('turns it off once the air is dry and the minimum time has passed', async () => {
    startDewHeater(ID, link);
    await tick(0);
    forecastHours.mockResolvedValue(flat(18, 5));
    await tick(5); // 25 minutes: still inside the 30 minute minimum
    expect(setDewHeater).toHaveBeenCalledTimes(1);
    await tick(2);
    expect(setDewHeater).toHaveBeenLastCalledWith(link, false, 100);
    expect(dewHeaterState(ID).ownedByGuard).toBe(false);
  });

  it('never touches a heater that was already on, not even when stopped', async () => {
    heater = true;
    forecastHours.mockResolvedValue(flat(18, 5)); // dry: a guard that owned it would switch it off after 30 minutes
    startDewHeater(ID, link);
    await tick(0);
    expect(dewHeaterState(ID)).toMatchObject({ phase: 'alreadyOn', ownedByGuard: false });
    await tick(8);
    await stopDewHeater(ID);
    expect(setDewHeater).not.toHaveBeenCalled();
    expect(dewHeaterState(ID).phase).toBe('off');
  });

  it('backs off for good when the person flips the switch', async () => {
    startDewHeater(ID, link);
    await tick(0);
    heater = false; // the person turned it off
    await tick(1);
    expect(dewHeaterState(ID).phase).toBe('manual');
    forecastHours.mockResolvedValue(flat(9, 5));
    await tick(2);
    expect(setDewHeater).toHaveBeenCalledTimes(1);
    await stopDewHeater(ID);
    expect(setDewHeater).toHaveBeenCalledTimes(1);
  });

  it('keeps the heater off on a low battery that is not charging, and says so', async () => {
    battery = { batteryPercent: 10, charging: false };
    startDewHeater(ID, link);
    await tick(0);
    expect(setDewHeater).not.toHaveBeenCalled();
    expect(dewHeaterState(ID).warning).toBe('batteryLow');
  });

  it('turns an owned heater off when the battery falls below the floor', async () => {
    startDewHeater(ID, link);
    await tick(0);
    battery = { batteryPercent: DEW_HEATER_DEFAULTS.batteryFloorPercent - 1, charging: false };
    await tick(1);
    expect(setDewHeater).toHaveBeenLastCalledWith(link, false, 100);
    expect(dewHeaterState(ID).warning).toBe('batteryLow');
  });

  it('warns and does nothing without a forecast', async () => {
    forecastHours.mockResolvedValue(null);
    startDewHeater(ID, link);
    await tick(0);
    expect(setDewHeater).not.toHaveBeenCalled();
    expect(dewHeaterState(ID).warning).toBe('noWeather');
  });

  it('warns without a site position', async () => {
    getActiveSite.mockReturnValue({ latitude: null, longitude: null });
    startDewHeater(ID, link);
    await tick(0);
    expect(dewHeaterState(ID).warning).toBe('noWeather');
  });

  it('retries a failed command on the next check', async () => {
    setDewHeater.mockRejectedValueOnce(new Error('refused'));
    startDewHeater(ID, link);
    await tick(0);
    expect(dewHeaterState(ID).warning).toBe('commandFailed');
    await tick(1);
    expect(heater).toBe(true);
    expect(dewHeaterState(ID).warning).toBeNull();
  });

  it('survives a short gap in the run (a refocus restart) but ends after 15 minutes idle', async () => {
    startDewHeater(ID, link);
    await tick(0);
    nativeImagingState.mockReturnValue({ running: false });
    await tick(2);
    expect(dewHeaterState(ID).enabled).toBe(true);
    nativeImagingState.mockReturnValue({ running: true });
    await tick(1);
    nativeImagingState.mockReturnValue({ running: false });
    await tick(3); // 10 minutes since the first idle check
    expect(dewHeaterState(ID).enabled).toBe(true);
    await tick(1); // 15 minutes
    expect(dewHeaterState(ID).enabled).toBe(false);
    expect(setDewHeater).toHaveBeenLastCalledWith(link, false, 100);
  });

  it('stop turns off a heater the guard turned on', async () => {
    startDewHeater(ID, link);
    await tick(0);
    await stopDewHeater(ID);
    expect(heater).toBe(false);
    expect(dewHeaterState(ID).enabled).toBe(false);
  });

  it('a plan that is stopped counts as idle', async () => {
    nativeImagingState.mockReturnValue({ running: false });
    readRunningPlan.mockResolvedValue({ state: 'stopped', plan: {} });
    startDewHeater(ID, link, 'plan');
    await tick(5);
    expect(dewHeaterState(ID).enabled).toBe(false);
  });

  it('a forecast that throws, or does not cover now, gives a warning and no switching', async () => {
    forecastHours.mockRejectedValue(new Error('offline'));
    startDewHeater(ID, link);
    await tick(0);
    expect(dewHeaterState(ID).warning).toBe('noWeather');
    forecastHours.mockResolvedValue(flat(9, 5).map(h => ({ ...h, time: new Date(Date.parse(h.time) - 48 * HOUR).toISOString() })));
    await tick(1);
    expect(dewHeaterState(ID).warning).toBe('noWeather');
    expect(setDewHeater).not.toHaveBeenCalled();
  });

  it('does not leave the heater on when a Stop lands while the on command is in flight', async () => {
    let release: () => void = () => undefined;
    setDewHeater.mockImplementationOnce(async (_l: unknown, on: boolean) => { await new Promise<void>(r => { release = r; }); heater = on; });
    startDewHeater(ID, link);
    await tick(0);
    await stopDewHeater(ID);
    release();
    await tick(0);
    expect(setDewHeater.mock.calls.map(c => c[1])).toEqual([true, false]);
    expect(heater).toBe(false);
    expect(dewHeaterState(ID)).toMatchObject({ enabled: false, ownedByGuard: false });
  });

  it('backs off for good when the person flips the switch before the guard has acted', async () => {
    forecastHours.mockResolvedValue(flat(18, 5)); // dry: the guard has nothing to do yet
    startDewHeater(ID, link);
    await tick(0);
    heater = true;
    await tick(1);
    heater = false;
    await tick(1);
    expect(dewHeaterState(ID).phase).toBe('manual');
    forecastHours.mockResolvedValue(flat(9, 5)); // wet now, but the person has taken over
    await tick(2);
    expect(setDewHeater).not.toHaveBeenCalled();
  });

  it('keeps ownership when a new run starts the guard again while the old one still owns the heater', async () => {
    startDewHeater(ID, link);
    await tick(0);
    expect(heater).toBe(true);
    startDewHeater(ID, link); // the old run ended on its own, and a new run ticked the box
    await tick(0);
    expect(dewHeaterState(ID)).toMatchObject({ phase: 'watching', ownedByGuard: true });
    forecastHours.mockResolvedValue(flat(18, 5));
    await tick(8);
    expect(setDewHeater).toHaveBeenLastCalledWith(link, false, 100);
  });

  it('a plan sent for later counts as running until its last block ends, whatever state the telescope reports', async () => {
    nativeImagingState.mockReturnValue({ running: false });
    readRunningPlan.mockResolvedValue({ state: 'stopped', plan: {} });
    startDewHeater(ID, link, 'plan', T0 + 2 * HOUR);
    await tick(10); // 50 minutes
    expect(dewHeaterState(ID).enabled).toBe(true);
    await tick(18); // past the end of the plan, then the 15 minute grace
    expect(dewHeaterState(ID).enabled).toBe(false);
  });

  it('a plan the telescope reports complete ends the guard even before its planned end', async () => {
    nativeImagingState.mockReturnValue({ running: false });
    readRunningPlan.mockResolvedValue({ state: 'complete', plan: {} });
    startDewHeater(ID, link, 'plan', T0 + 8 * HOUR);
    await tick(5);
    expect(dewHeaterState(ID).enabled).toBe(false);
  });

  it('ends when the telescope stops answering and nothing is running', async () => {
    startDewHeater(ID, link);
    await tick(0);
    nativeImagingState.mockReturnValue({ running: false });
    getTelemetry.mockRejectedValue(new Error('no link'));
    await tick(4);
    expect(dewHeaterState(ID).enabled).toBe(false);
  });

  it('keeps a warning on the state when the off command fails at stop', async () => {
    startDewHeater(ID, link);
    await tick(0);
    setDewHeater.mockRejectedValueOnce(new Error('refused'));
    const after = await stopDewHeater(ID);
    expect(after.warning).toBe('commandFailed');
  });
});
