/**
 * Planner scheduled blocks: client for /api/v1/planned-sessions.
 */
import { authHeaders, BASE, errorMessage, fetchJSON } from './client';
import type { FilterBand } from '../moonProximity';

export interface PlannedSession {
  id: number;
  objectId: string;
  objectName: string;
  ra: number;
  dec: number;
  startTime: string;
  endTime: string;
  notes: string;
  /** JSON-serialized mosaic framing saved from the Framing & Mosaic planner
   *  for this scheduled block, or null if none was saved. See FramingModal.tsx. */
  framingSetup: string | null;
  /** What the block will be shot through, for its Moon check. Null = not set
   *  (checked as broadband). Absent from servers that predate it. */
  filterBand?: FilterBand | null;
  /** The filter picked for the block ("D2", "Ha"), or null. */
  filter?: string | null;
  /** 1 when the user marked the block as deliberately skipped. Absent on
   *  rows from servers that predate plan vs actual. */
  skipped?: number;
  /** Plan vs actual, computed by the server from the library on read
   *  (server/lib/planOutcome.ts). Null when it could not be computed. */
  outcome?: PlanOutcome | null;
  /** Capture settings for sending the block to a telescope. Absent on older servers. */
  telescopeId?: string | null;
  exposureSec?: number | null;
  gain?: number | null;
  /** The DWARF shooting schedule the block was last sent in, and when. */
  dwarfScheduleId?: string | null;
  dwarfExportedAt?: string | null;
  dwarfExportHash?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type PlanOutcomeStatus = 'upcoming' | 'in_progress' | 'awaiting_import' | 'done' | 'partial' | 'missed' | 'skipped';

export interface PlanOutcome {
  status: PlanOutcomeStatus;
  plannedSec: number;
  achievedSec: number;
  frames: number;
}

export interface PlannedSessionCreate {
  objectId: string;
  objectName: string;
  ra: number;
  dec: number;
  startTime: string;
  endTime: string;
  notes?: string;
  filterBand?: FilterBand | null;
  filter?: string | null;
  telescopeId?: string | null;
}

interface PlannedSessionPatch {
  startTime?: string;
  endTime?: string;
  notes?: string;
  /** null clears it. */
  filterBand?: FilterBand | null;
  filter?: string | null;
  framingSetup?: string;
  skipped?: boolean;
  /** A comet or asteroid block moved to another time takes the body's position then. */
  ra?: number;
  dec?: number;
  telescopeId?: string | null;
  exposureSec?: number | null;
  gain?: number | null;
}

/** `outcomes: false` leaves plan vs actual out: the server works it out from the library, which is slow for a long range. */
export const listPlannedSessions = (range?: { from: string; to: string; outcomes?: false }) => {
  const qs = range
    ? `?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}${range.outcomes === false ? '&outcomes=0' : ''}`
    : '';
  return fetchJSON<PlannedSession[]>(`/planned-sessions${qs}`);
};

export const createPlannedSession = (body: PlannedSessionCreate) =>
  fetchJSON<PlannedSession>('/planned-sessions', { method: 'POST', body: JSON.stringify(body) });

export const updatePlannedSession = (id: number, patch: PlannedSessionPatch) =>
  fetchJSON<PlannedSession>(`/planned-sessions/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });

export const deletePlannedSession = (id: number) =>
  fetchJSON<{ deleted: boolean }>(`/planned-sessions/${id}`, { method: 'DELETE' });

/** Plan vs actual for one object on one observing night. Mirrors
 *  server/lib/planOutcome.ts PlanNightSummary. */
export interface PlanNightSummary {
  night: string;
  objectId: string;
  objectName: string;
  libraryObjectIds: string[];
  blocks: number;
  plannedSec: number;
  achievedSec: number;
  frames: number;
  status: PlanOutcomeStatus;
}

// ─── DWARF on-device shooting schedule ──────────────────────────────────────
// Mirrors server/lib/dwarfSchedule/ (service.ts, build.ts).

export interface DwarfTelescope {
  id: string;
  name: string;
  kind: string;
  modelLabel: string;
  host: string | null;
  exposures: number[];
  gainMin: number;
  gainMax: number;
  gainStep: number;
  /** Every gain the model accepts. */
  gains: number[];
  /** Built-in filters; empty for a model with none. */
  filters: string[];
  /** False for a model no schedule has been sent to yet. */
  fieldTested: boolean;
}

export type DwarfIssueCode =
  | 'no-blocks' | 'site-no-coords' | 'missing-exposure' | 'invalid-exposure' | 'missing-gain'
  | 'invalid-gain' | 'unknown-filter' | 'too-short' | 'overlap' | 'in-past' | 'too-far-ahead'
  | 'filter-guessed' | 'trimmed' | 'skipped' | 'low-altitude' | 'mosaic-ignored' | 'already-started';

export interface DwarfIssue {
  code: DwarfIssueCode;
  blockId?: number;
  objectName?: string;
  data?: Record<string, unknown>;
}

export interface DwarfTask {
  blockId: number;
  objectName: string;
  startSec: number;
  endSec: number;
  exposure: { sec: number; index: number; name: string };
  gain: number;
  count: number;
  filter: { index: number; name: string; label: string } | null;
  hash: string;
}

export interface DwarfPreview {
  scheduleId: string;
  scheduleName: string;
  startSec: number | null;
  endSec: number | null;
  tasks: DwarfTask[];
  errors: DwarfIssue[];
  warnings: DwarfIssue[];
  telescope: DwarfTelescope;
  siteName: string;
}

/** Exposure and gain for the blocks that have none of their own. Stored on those blocks only once the schedule is on the telescope. */
export interface DwarfExportDefaults {
  exposureSec?: number | null;
  gain?: number | null;
}

export type DwarfExportResult =
  | { status: 'invalid'; preview: DwarfPreview }
  | { status: 'conflict'; preview: DwarfPreview; conflictScheduleIds: string[]; canReplace: boolean; previousLost?: boolean }
  | { status: 'sent'; preview: DwarfPreview; scheduleId: string; deviceId: number; replaced: string[] }
  | { status: 'refused'; preview: DwarfPreview; deviceCode: number; previousLost?: boolean };

export interface DwarfExportBody {
  night: string;
  telescopeId: string;
  sessionIds: number[];
  defaults?: DwarfExportDefaults;
  focusMode?: 0 | 1;
  replace?: boolean;
}

export interface DwarfDeviceSchedule {
  scheduleId: string;
  name: string;
  state: number;
  result: number;
  startTime: string;
  endTime: string;
  locked: boolean;
  fromNebulis: boolean;
  tasks: Array<{
    name: string; startTime: string | null; endTime: string | null; state: number;
    filter: string | null; exposureSec: number | null; gain: number | null; count: number | null;
  }>;
}

export const listDwarfTelescopes = () => fetchJSON<DwarfTelescope[]>('/planned-sessions/dwarf-telescopes');

export const previewDwarfExport = (body: DwarfExportBody) =>
  fetchJSON<DwarfPreview>('/planned-sessions/dwarf-export/preview', { method: 'POST', body: JSON.stringify(body) });

export const sendDwarfExport = (body: DwarfExportBody) =>
  fetchJSON<DwarfExportResult>('/planned-sessions/dwarf-export', { method: 'POST', body: JSON.stringify(body) });

export const listDwarfDeviceSchedules = (telescopeId: string) =>
  fetchJSON<DwarfDeviceSchedule[]>(`/planned-sessions/dwarf-schedules?telescopeId=${encodeURIComponent(telescopeId)}`);

export type DwarfCamera = 'tele' | 'wide';
/** How hard the telephoto picture is stretched; null for the picture as shot. */
export type DwarfStretch = 'soft' | 'medium';

/** What the DWARFLAB app writes over its live view (GET /planned-sessions/dwarf-live-status). Read only. */
export interface DwarfCameraSettings {
  exposure: string | null;
  exposureAuto: boolean;
  gain: number | null;
  gainAuto: boolean;
  filter: string | null;
  resolution: string | null;
}
export interface DwarfLiveStatus {
  connected: boolean;
  error: 'unreachable' | 'occupied' | null;
  mode: DwarfModeName | null;
  cameras: Record<DwarfCamera, DwarfCameraSettings>;
  activity: {
    kind: 'focusing' | 'calibrating' | 'goto' | 'tracking' | 'shooting';
    state: 'running' | 'stopping' | 'solving';
    target: string | null;
    frames: { total: number; done: number; stacked: number } | null;
  } | null;
  mount: 'eq' | 'altaz' | null;
  temperatureC: number | null;
  batteryPercent: number | null;
  charging: boolean | null;
  storage: { freeGb: number; totalGb: number } | null;
  focusPosition: number | null;
  lights: Record<DwarfLight, boolean | null>;
  options: { exposures: { value: number; name: string }[]; gains: number[]; filters: { index: number; label: string }[]; maxCount: number } | null;
  lastError: { command: DwarfCommand; code: number; at: number } | null;
}
export type DwarfLight = 'ring' | 'battery';
export type DwarfCommand = 'calibrate' | 'goto' | 'shoot' | 'stop' | 'focus' | 'autofocus' | 'mode' | 'settings' | 'light';
export type DwarfMode = 'deep-sky' | 'solar-system';
export type DwarfModeName = 'general' | 'deep-sky' | 'solar-system' | 'milky-way' | 'star-trails' | 'auto-capture' | 'panorama';
export const DWARF_SOLAR_TARGETS = ['moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune'] as const;
export type DwarfSolarTarget = (typeof DWARF_SOLAR_TARGETS)[number];

/** The basic orders under the live view. Each resolves once the order is sent; the live status shows the progress. */
export const dwarfControl = {
  calibrate: (telescopeId: string) => fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/calibrate?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST' }),
  goto: (telescopeId: string, object: string) => fetchJSON<{ id: string }>(`/planned-sessions/dwarf-control/goto?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST', body: JSON.stringify({ object }) }),
  shoot: (telescopeId: string, settings: { exposure: number; gain: number; filter: number | null; count: number; auto?: boolean }) =>
    fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/shoot?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST', body: JSON.stringify(settings) }),
  focus: (telescopeId: string, direction: 'up' | 'down') =>
    fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/focus?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST', body: JSON.stringify({ direction }) }),
  focusInfinity: (telescopeId: string) => fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/focus-infinity?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST' }),
  autofocus: (telescopeId: string) => fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/autofocus?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST' }),
  gotoSolar: (telescopeId: string, solar: DwarfSolarTarget) =>
    fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/goto?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST', body: JSON.stringify({ solar }) }),
  settings: (telescopeId: string, change: { auto?: boolean; exposure?: number; gain?: number; filter?: number }) =>
    fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/settings?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST', body: JSON.stringify(change) }),
  mode: (telescopeId: string, mode: DwarfMode) =>
    fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/mode?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST', body: JSON.stringify({ mode }) }),
  light: (telescopeId: string, light: DwarfLight, on: boolean) =>
    fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/light?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST', body: JSON.stringify({ light, on }) }),
  stop: (telescopeId: string) => fetchJSON<{ sent: boolean }>(`/planned-sessions/dwarf-control/stop?telescopeId=${encodeURIComponent(telescopeId)}`, { method: 'POST' }),
};

export function fetchDwarfLiveStatus(telescopeId: string, signal?: AbortSignal): Promise<DwarfLiveStatus> {
  return fetchJSON<DwarfLiveStatus>(`/planned-sessions/dwarf-live-status?telescopeId=${encodeURIComponent(telescopeId)}`, { signal });
}

/**
 * What the DWARF's camera sees now, as a JPEG blob, the telephoto one stretched (as the DWARFLAB app shows its stack) when a level is given (the request carries the login, which an <img> src could not); null while the
 * stream is starting. Throws with the server's reason when there is no video.
 */
export async function fetchDwarfLiveFrame(telescopeId: string, camera: DwarfCamera, stretch: DwarfStretch | null, signal?: AbortSignal): Promise<Blob | null> {
  const res = await fetch(`${BASE}/planned-sessions/dwarf-live?telescopeId=${encodeURIComponent(telescopeId)}&camera=${camera}${stretch && camera === 'tele' ? `&stretch=${stretch}` : ''}`, {
    headers: authHeaders(), signal,
  });
  if (res.status === 204) return null;
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    throw new Error(errorMessage(body, `HTTP ${res.status}`));
  }
  return res.blob();
}

/** Puts a schedule stored on the DWARF back into the planner (that telescope's blocks of its night). */
export const loadDwarfDeviceSchedule = (telescopeId: string, scheduleId: string) =>
  fetchJSON<{ night: string; created: number; updated: number; removed: number }>(
    `/planned-sessions/dwarf-schedules/${encodeURIComponent(scheduleId)}/load?telescopeId=${encodeURIComponent(telescopeId)}`,
    { method: 'POST' },
  );

/** `removeBlocks` also removes the blocks sent in it that have not started from the planner. */
export const deleteDwarfDeviceSchedule = (telescopeId: string, scheduleId: string, removeBlocks: boolean) =>
  fetchJSON<{ deleted: boolean; blocksRemoved: number }>(
    `/planned-sessions/dwarf-schedules/${encodeURIComponent(scheduleId)}?telescopeId=${encodeURIComponent(telescopeId)}${removeBlocks ? '&removeBlocks=1' : ''}`,
    { method: 'DELETE' },
  );

/** Per-night plan summaries for observing nights in [from, to] (YYYY-MM-DD). */
export const listPlanNights = (from: string, to: string) =>
  fetchJSON<PlanNightSummary[]>(`/planned-sessions/nights?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
