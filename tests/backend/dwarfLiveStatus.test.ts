/**
 * The DWARF's live status (server/lib/dwarfSchedule/liveStatus.ts): what the device state (16405), the camera settings (HTTP
 * 8082) and the notifications become, as the DWARFLAB app writes them over its live view. No telescope: messages are built here,
 * with the shapes measured on a DWARF 3 (V1.5.5.1) on 2026-12-21.
 */
import { describe, it, expect } from 'vitest';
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
    expect(status).toMatchObject({ mode: null, mount: 'altaz' });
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
