import { fetchJSON } from './client';
import type { CaptureEventType } from './captureLog';
import type { SkyConditions } from './seestarControl';

/** Mirrors AsiairLive in server/lib/asiair/live.ts. */
export interface AsiairLive {
  host: string | null;
  imager: {
    connected: boolean;
    error: string | null;
    temperatureC: number | null;
    coolerPowerPct: number | null;
    signalDbm: number | null;
    firmware: number | null;
    piTempC: number | null;
    piWarning: 'undervolt' | 'overtemp' | 'overcurrent' | null;
    rotatorDeg: number | null;
    updatedAt: number | null;
    lastAlert: { at: number; message: string } | null;
  };
  guider: {
    connected: boolean;
    error: string | null;
    appState: string | null;
    appStateAt: number | null;
    settling: boolean;
    pixelScale: number | null;
    recent: { rmsRa: number | null; rmsDec: number | null; rmsTotal: number | null; steps: number; starLost: number };
    /** [ms since epoch, RA, Dec, star lost 0/1]: arc-seconds when pixelScale is known, else pixels. */
    steps: [number, number | null, number | null, number][];
    lastStarLostAt: number | null;
    lastSettle: { at: number; ok: boolean; error: string | null } | null;
    lastDitherAt: number | null;
    lastAlert: { at: number; message: string } | null;
  };
  plan: {
    night: string | null;
    target: string | null;
    running: boolean;
    batch: { count: number; exposureSec: number | null; frameType: string; done: number } | null;
    lastFrameAt: string | null;
    lastLineAt: string | null;
    lights: number;
    integrationSec: number;
    lastAutofocus: { at: string; position: number | null; temperatureC: number | null } | null;
    flips: number;
    lastFlipAt: string | null;
    problems: number;
    mount: { raHours: number | null; decDeg: number | null; solved: boolean; at: string | null; tracking: boolean | null; home: boolean };
    filter: string | null;
    rotatorDeg: number | null;
    recent: { at: string; type: CaptureEventType; target: string | null; message: string; data: Record<string, unknown> }[];
  };
  /** What the imager and the mount said as it happened (ms since epoch). */
  rig: {
    progress: {
      target: string | null; targetIndex: number | null; targets: number | null; frameType: string | null;
      done: number | null; total: number | null; planDone: number | null; planTotal: number | null; at: number;
    } | null;
    sequence: { state: 'running' | 'failed' | 'ended'; error: string | null; at: number } | null;
    exposure: { page: string | null; tag: string | null; seconds: number | null; startedAt: number; state: 'running' | 'complete' | 'failed' } | null;
    lastFile: { name: string; at: number } | null;
    solve: { at: number; ok: boolean; stars: number | null; error: string | null; failsInRow: number } | null;
    goto: { kind: 'center' | 'flip'; state: 'running' | 'complete' | 'failed'; attempts: number | null; error: string | null; at: number } | null;
    lastFlipAt: number | null;
    autofocus: { state: 'running' | 'complete' | 'failed'; position: number | null; hfd: number | null; at: number } | null;
    focuserPosition: number | null;
    filterSlot: number | null;
    rotatorTargetDeg: number | null;
    mount: { raHours: number | null; decDeg: number | null; tracking: boolean | null; slewing: boolean; home: boolean; at: number } | null;
  };
  /** When the server made this answer, ms since epoch. */
  now: number;
  pierSide: { side: string; at: string } | null;
  logReadAt: number | null;
  heard: Record<string, number>;
}

/** An ASIAIR's night as it happens. Asking keeps the server listening to it; it stops a minute and a half after the last ask. */
export const getAsiairLive = (id: string) => fetchJSON<AsiairLive>(`/telescopes/${encodeURIComponent(id)}/asiair/live`);

/** The sky now at the observing site, the same readings a Seestar's Control page shows. */
export const getAsiairConditions = (id: string) => fetchJSON<SkyConditions | null>(`/telescopes/${encodeURIComponent(id)}/asiair/conditions`);
