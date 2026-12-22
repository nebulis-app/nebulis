/**
 * The DWARF's live status (server/lib/dwarfSchedule/liveStatus.ts): what the device state (16405), the camera settings (HTTP
 * 8082) and the notifications become, as the DWARFLAB app writes them over its live view. No telescope: messages are built here,
 * with the shapes measured on a DWARF 3 (V1.5.5.1) on 2026-12-21.
 */
import { describe, it, expect, vi } from 'vitest';
import { ProtoWriter } from '../../server/lib/dwarfSchedule/protobuf';
import { StatusWatcher, applyDeviceState, applySettings, type DwarfLiveStatus } from '../../server/lib/dwarfSchedule/liveStatus';

const blank = (): DwarfLiveStatus => new StatusWatcher('192.0.2.30').status;
const msg = (build: (w: ProtoWriter) => ProtoWriter) => Buffer.from(build(new ProtoWriter()).finish());

describe('DWARF live status', () => {
  it('reads mode, storage, temperature, mount and battery from the device state, and not its location', () => {
    const status = blank();
    const device = msg(w => w
      .bytes(4, msg(s => s.int(1, 7).int(2, 104)))
      .bytes(7, msg(s => s.int(2, 21)))
      .bytes(8, msg(s => s.int(1, 1)))
      .bytes(9, msg(s => s.int(1, 100)))
      .bytes(10, msg(s => s.double(1, 1.5).double(2, 40.5))));
    applyDeviceState(status, msg(w => w.int(1, 2).bytes(6, device)));
    expect(status).toMatchObject({ mode: 'deep-sky', storage: { freeGb: 7, totalGb: 104 }, temperatureC: 21, mount: 'eq', batteryPercent: 100 });
    expect(JSON.stringify(status)).not.toContain('40.5');
    applyDeviceState(status, msg(w => w.int(1, 1).bytes(6, msg(d => d.bytes(8, msg(s => s.int(1, 2)))))));
    expect(status).toMatchObject({ mode: 'general', mount: 'altaz' });
  });

  it('reads exposure, gain, filter and resolution per camera from the camera settings', () => {
    const status = blank();
    applySettings(status, JSON.stringify({ data: { cameraParams: [
      { cameraId: 0, specialParams: { exp: { currentValue: 150, currentMode: 1, values: [{ value: 150, name: '10' }] }, gain: { currentValue: 60, currentMode: 1 } },
        generalParams: [{ name: 'filterType', currentValue: 1 }, { name: 'resolutionType', currentValue: 0 }] },
      { cameraId: 1, specialParams: { exp: { currentValue: 3, currentMode: 0, values: [{ value: 3, name: '1/30' }] }, gain: { currentValue: 0, currentMode: 0 } },
        generalParams: [{ name: 'resolutionType', currentValue: 1 }] },
    ] } }));
    expect(status.cameras.tele).toEqual({ exposure: '10', exposureAuto: false, gain: 60, gainAuto: false, filter: 'Astro', resolution: '4K' });
    expect(status.cameras.wide).toEqual({ exposure: '1/30', exposureAuto: true, gain: 0, gainAuto: true, filter: null, resolution: '1080P' });
  });

  it('follows a one-click GOTO from calibration to tracking, then a capture with its frames', () => {
    const w = new StatusWatcher('192.0.2.31');
    const oneClick = (phase: number, state: number) => msg(m => m.bytes(phase, msg(s => s.int(1, state).string(2, 'M31'))));
    w.handleNotify(15233, oneClick(2, 1));
    expect(w.status.activity).toMatchObject({ kind: 'calibrating', state: 'running' });
    w.handleNotify(15233, oneClick(2, 4));
    expect(w.status.activity).toMatchObject({ kind: 'calibrating', state: 'solving' });
    w.handleNotify(15233, oneClick(2, 3));
    w.handleNotify(15233, oneClick(3, 1));
    expect(w.status.activity).toMatchObject({ kind: 'goto', state: 'running', target: 'M31' });
    w.handleNotify(15233, oneClick(3, 3));
    w.handleNotify(15233, oneClick(4, 1));
    expect(w.status.activity).toMatchObject({ kind: 'tracking', target: 'M31' });

    w.handleNotify(15208, msg(m => m.int(1, 1)));
    w.handleNotify(15209, msg(m => m.int(1, 5).int(3, 2).int(5, 150).string(7, 'M31')));
    w.handleNotify(15209, msg(m => m.int(1, 5).int(4, 1).string(7, 'M31')));
    expect(w.status.activity).toMatchObject({ kind: 'shooting', target: 'M31', frames: { total: 5, done: 2, stacked: 1 } });
    w.handleNotify(15208, msg(m => m.int(1, 3)));
    expect(w.status.activity).toMatchObject({ kind: 'tracking' });
    w.handleNotify(15233, oneClick(4, 3));
    expect(w.status.activity).toBeNull();
  });

  it('keeps battery, storage and temperature from their notifications', () => {
    const w = new StatusWatcher('192.0.2.32');
    w.handleNotify(15201, msg(m => m.int(1, 87)));
    w.handleNotify(15203, msg(m => m.int(1, 6).int(2, 104)));
    w.handleNotify(15243, msg(m => m.int(2, 19)));
    expect(w.status).toMatchObject({ batteryPercent: 87, storage: { freeGb: 6, totalGb: 104 }, temperatureC: 19 });
  });
});

describe('DWARF live controls', () => {
  const body = JSON.stringify({ data: {
    cameraParams: [{ cameraId: 0,
      specialParams: { exp: { paramId: "ID_EXP", values: [{ value: 3, name: '1/30' }, { value: 111, name: '0.5' }, { value: 120, name: '1' }, { value: 150, name: '10' }, { value: 162, name: '60' }] },
        gain: { paramId: "ID_GAIN", values: [30, 40, 60] } },
      generalParams: [{ name: 'filterType', paramId: "ID_FILTER", currentValue: 0 }] }],
    shootingTechSettings: [{ cameraId: 0, generalParams: [{ name: 'stackCount', paramId: "ID_COUNT", maxValue: 999 }] }],
  } })
    // The DWARF sends the ids as bare numbers too large for a JavaScript number: written into the text after stringify.
    .replace('"ID_EXP"', '144396663052566529').replace('"ID_GAIN"', '144396663052566530')
    .replace('"ID_FILTER"', '144396663052566541').replace('"ID_COUNT"', '144678138029277200');

  it('reads the 64-bit setting ids exactly, as text', async () => {
    const { readParamIds } = await import('../../server/lib/dwarfSchedule/liveStatus');
    expect(readParamIds(body)).toEqual({ exp: 144396663052566529n, gain: 144396663052566530n, filter: 144396663052566541n, count: 144678138029277200n });
  });

  it('offers the astro exposures of 1 s and longer, the gains and the most frames', async () => {
    const { readOptions } = await import('../../server/lib/dwarfSchedule/liveStatus');
    expect(readOptions(body)).toEqual({
      exposures: [{ value: 120, name: '1' }, { value: 150, name: '10' }, { value: 162, name: '60' }],
      gains: [30, 40, 60],
      filters: [],
      maxCount: 999,
    });
  });

  it('keeps the controls to the model: DWARF 3 gains from 40 and its three filters, no filter on a DWARF II', async () => {
    const { optionsForModel } = await import('../../server/lib/dwarfSchedule/liveStatus');
    const { DWARF_MODELS } = await import('../../server/lib/dwarfSchedule/models');
    const offered = {
      exposures: [{ value: 120, name: '1' }, { value: 156, name: '15' }, { value: 162, name: '60' }],
      gains: [0, 2, 5, 30, 40, 60, 240], filters: [], maxCount: 999,
    };
    const d3 = optionsForModel(offered, DWARF_MODELS['dwarf-3']!)!;
    expect(d3.gains).toEqual([40, 60, 240]);
    expect(d3.exposures.map(e => e.name)).toEqual(['1', '15', '60']);
    expect(d3.filters.map(f => f.label)).toEqual(['VIS', 'Astro', 'HO']);
    const d2 = optionsForModel(offered, DWARF_MODELS['dwarf-2']!)!;
    expect(d2.exposures.map(e => e.name)).toEqual(['1', '15']);
    expect(d2.filters).toEqual([]);
    expect(optionsForModel(offered, DWARF_MODELS['dwarf-mini']!)!.filters.map(f => f.label)).toEqual(['Astro', 'HO']);
  });

  it('finds a catalog object by designation, with its coordinates in hours and degrees', async () => {
    const { resolveObject, DwarfControlError } = await import('../../server/lib/dwarfSchedule/liveControl');
    const m31 = resolveObject('M31');
    expect(m31.raHours).toBeGreaterThan(0.6);
    expect(m31.raHours).toBeLessThan(0.8);
    expect(m31.decDeg).toBeGreaterThan(41);
    expect(m31.decDeg).toBeLessThan(41.5);
    expect(() => resolveObject('Not a real object 12345')).toThrow(DwarfControlError);
  });
});

describe('DWARF after a capture', () => {
  const ids = { exp: 1n, gain: 2n, filter: 3n, count: 4n };
  const watcherWith = (shootCode: number) => {
    const sent: number[] = [];
    const w = new StatusWatcher('192.0.2.40');
    const request = vi.fn(async (_module: number, cmd: number) => { sent.push(cmd); return msg(m => m.int(1, cmd === 11005 ? shootCode : 0)); });
    Object.assign(w as unknown as Record<string, unknown>, { client: { request, close: () => {} }, params: ids, readSettings: async () => {} });
    return { w, sent };
  };
  const state = (w: StatusWatcher, value: number) => w.handleNotify(15208, msg(m => m.int(1, value)));
  const shot = { exposure: 150, gain: 60, filter: 0, count: 5 };

  it('goes back to the live view once, when a capture it started ends', async () => {
    vi.useFakeTimers();
    try {
      const { w, sent } = watcherWith(0);
      await w.shoot(shot);
      state(w, 1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sent).not.toContain(11010);
      state(w, 3);
      state(w, 3);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sent.filter(c => c === 11010)).toHaveLength(1);
    } finally { vi.useRealTimers(); }
  });

  it('leaves a capture started in the app alone, also after one of its own was refused', async () => {
    vi.useFakeTimers();
    try {
      const { w, sent } = watcherWith(-11501);
      state(w, 1);
      state(w, 3);
      await w.shoot(shot);
      await vi.advanceTimersByTimeAsync(100);
      state(w, 1);
      state(w, 3);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(sent).not.toContain(11010);
    } finally { vi.useRealTimers(); }
  });
});

describe("DWARF's own lights", () => {
  it('reads the ring and the battery level light from the device state and their notices', () => {
    const w = new StatusWatcher('192.0.2.41');
    expect(w.status.lights).toEqual({ ring: null, battery: null });
    applyDeviceState(w.status, msg(m => m.int(1, 2).bytes(6, msg(d => d.bytes(1, msg(l => l.int(1, 1))).message(2, Buffer.alloc(0))))));
    expect(w.status.lights).toEqual({ ring: true, battery: false });
    w.handleNotify(15221, msg(m => m.int(1, 0)));
    w.handleNotify(15222, msg(m => m.int(1, 1)));
    expect(w.status.lights).toEqual({ ring: false, battery: true });
  });

  it('sends the order of each light to module 5, and never the ones that power off or restart', async () => {
    const w = new StatusWatcher('192.0.2.42');
    const sent: [number, number][] = [];
    let code = 0;
    const request = async (module: number, cmd: number) => { sent.push([module, cmd]); return msg(m => m.int(1, code)); };
    Object.assign(w as unknown as Record<string, unknown>, { client: { request, close: () => {} } });
    await w.setLight('ring', true);
    await w.setLight('ring', false);
    await w.setLight('battery', true);
    await w.setLight('battery', false);
    expect(sent).toEqual([[5, 13500], [5, 13501], [5, 13503], [5, 13504]]);
    // The state is the DWARF's to report, in its notices.
    expect(w.status.lights).toEqual({ ring: null, battery: null });
    code = -13801;
    await w.setLight('ring', true);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(w.status.lastError).toMatchObject({ command: 'light', code: -13801 });
  });

  it('does not wait for an answer the DWARF never gives', async () => {
    const w = new StatusWatcher('192.0.2.43');
    Object.assign(w as unknown as Record<string, unknown>, { client: { request: () => new Promise(() => {}), close: () => {} } });
    await w.setLight('ring', false);
    expect(w.status.lastError).toBeNull();
  });
});

describe('DWARF focus in the live status', () => {
  it('reads the focus position from the device state and its notice, and shows the autofocus', async () => {
    const { StatusWatcher, applyDeviceState } = await import('../../server/lib/dwarfSchedule/liveStatus');
    const { ProtoWriter } = await import('../../server/lib/dwarfSchedule/protobuf');
    const state = new ProtoWriter().int(1, 2).message(4, new ProtoWriter().message(2, new ProtoWriter().int(1, 635).finish()).finish()).finish();
    const watcher = new StatusWatcher('192.0.2.1');
    applyDeviceState(watcher.status, Buffer.from(state));
    expect(watcher.status.focusPosition).toBe(635);
    watcher.handleNotify(15257, Buffer.from(new ProtoWriter().int(1, 636).finish()));
    expect(watcher.status.focusPosition).toBe(636);
    watcher.handleNotify(15278, Buffer.from(new ProtoWriter().int(1, 1).finish()));
    expect(watcher.status.activity?.kind).toBe('focusing');
    watcher.handleNotify(15278, Buffer.from(new ProtoWriter().int(1, 3).finish()));
    expect(watcher.status.activity).toBeNull();
  });
});

describe('DWARF shooting modes', () => {
  it('names the mode numbers', async () => {
    const { modeFromNumber } = await import('../../server/lib/dwarfSchedule/liveStatus');
    expect(modeFromNumber(2)).toBe('deep-sky');
    for (const n of [3, 8, 9, 10]) expect(modeFromNumber(n)).toBe('solar-system');
    expect([1, 4, 5, 6, 7].map(modeFromNumber)).toEqual(['general', 'milky-way', 'star-trails', 'auto-capture', 'panorama']);
    expect(modeFromNumber(11)).toBeNull();
  });
});
