/**
 * A control-page status built from what the telescope reports over its own channel. The page reads one shape.
 *
 * The position is telemetry's `pointing`, already converted to J2000. The sensor temperature is used when the firmware reports it
 * (some do not); the camera state, fan and focuser movement read as unknown, and the page does not draw a dash as if it were a reading.
 */
import { heaterOnFromTelemetry, type ScopeTelemetry } from '../telemetry.js';
import type { SeestarStatus } from '../controlTypes.js';
import { FOCUSER_RANGE, NUDGE_LIMITS } from './commands.js';

/** The native nudge scale: speed 240 is about one degree a second. */
const MAX_AXIS_DEG_PER_S = NUDGE_LIMITS.speedMax / 240;

export function statusFromTelemetry(t: ScopeTelemetry, now: Date = new Date()): SeestarStatus {
  const camera = t.cameras.main;
  const focuser = t.focusers.main;
  // ASCOM CameraStates: 0 idle, 1 waiting, 2 exposing, 3 reading, 4 download, 5 error. Some firmware reports the word instead.
  const CAMERA_STATES: Record<string, number> = { idle: 0, waiting: 1, exposing: 2, reading: 3, download: 4, downloading: 4, error: 5 };
  const cameraState = camera?.state == null ? null : (/^\d+$/.test(camera.state) ? Number(camera.state) : CAMERA_STATES[camera.state.toLowerCase()] ?? null);
  // The firmware's own exposure list, when it reports one, is a better bound than a guess. Its gain range is fixed by the protocol
  // (0 to 300, low-gain below 80), not reported per unit.
  const exposures = t.filterWheel.exposureSec.length > 0 ? t.filterWheel.exposureSec : null;
  const heater = heaterOnFromTelemetry(t);
  return {
    checkedAt: now.toISOString(),
    reachable: true,
    error: null,
    name: t.device.name,
    mount: {
      connected: true,
      tracking: t.mount.tracking,
      // The firmware reports what kind of move the mount is doing; anything but `none` is a slew.
      slewing: t.mount.moveType === null ? null : t.mount.moveType !== 'none',
      atPark: t.mount.armClosed,
      atHome: null,
      ra: t.pointing.raHours,
      dec: t.pointing.decDeg,
    },
    camera: {
      connected: camera !== null,
      state: cameraState,
      temperatureC: camera?.temperatureC ?? null,
      gain: camera?.gain ?? null,
      fanSpeed: camera?.fanSpeed ?? null,
      dewHeaterOn: heater,
    },
    focuser: {
      connected: focuser !== null,
      position: focuser?.position ?? null,
      // A focuser that reports itself idle is still; any other reported state is movement.
      isMoving: focuser?.state == null ? null : focuser.state !== 'idle',
    },
    filterWheel: { connected: t.filterWheel.names.length > 0, position: t.filterWheel.position, names: t.filterWheel.names },
    limits: {
      camera: camera
        ? {
            // The chip size comes from the telescope. The portrait fallback is only for a firmware that does not report one.
            width: camera.chipWidth ?? 1080,
            height: camera.chipHeight ?? 1920,
            gainMin: 0,
            gainMax: 300,
            exposureMinS: exposures ? Math.min(...exposures) : 0.1,
            exposureMaxS: exposures ? Math.max(...exposures) : 60,
          }
        : null,
      focuserMax: focuser?.max ?? FOCUSER_RANGE.max,
      axisMaxRate: { primary: MAX_AXIS_DEG_PER_S, secondary: MAX_AXIS_DEG_PER_S },
      dewHeaterSupported: true,
    },
  };
}
