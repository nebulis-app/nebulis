import { fetchJSON } from './client';

/** Mirrors PreflightItem in server/lib/seestar/planRunPreflight.ts. */
export type PreflightCode =
  | 'unreachable' | 'notConnected' | 'nothingToRun'
  | 'parked' | 'noCamera' | 'noSolver' | 'darkFilter' | 'scopeImaging'
  | 'blockPast' | 'blockLow' | 'blockMoon' | 'overlap' | 'clouds' | 'noSite' | 'alreadySent' | 'noSpace' | 'lowSpace' | 'storageShort';

export interface PreflightItem {
  code: PreflightCode;
  level: 'ok' | 'warn' | 'block';
  blockId?: number;
  data?: Record<string, string | number | null>;
}

export interface PreflightResult {
  ok: boolean;
  items: PreflightItem[];
}

export interface PlanRunRequest {
  telescopeId: string;
  sessionIds: number[];
  /** Plate solve and nudge the aim after each slew. */
  center: boolean;
  parkWhenDone: boolean;
}

const post = <T>(path: string, body: Record<string, unknown> = {}) => fetchJSON<T>(`/plan-runs${path}`, { method: 'POST', body: JSON.stringify(body) });

export const preflightPlanRun = (req: PlanRunRequest) => post<PreflightResult>('/preflight', { ...req });

// ---- The telescope's own plan (the only plan the app sends) ---------------------------------

/** What the server sent to the telescope, so the page can say what it asked for. */
export interface TelescopePlanTarget { targetId: number; name: string; raHours: number; decDegrees: number; lightPollutionFilter: boolean; startMinute: number; durationMinutes: number }

export interface TelescopePlanResult {
  /** False when the safety check blocked the plan; nothing was sent. */
  sent: boolean;
  preflight: PreflightResult;
  plan: { name: string; date: string; targets: TelescopePlanTarget[] } | null;
}

/** Mirrors PlanTargetView in server/lib/seestar/native/planView.ts. */
export interface TelescopePlanTargetView {
  index: number;
  name: string;
  objectId: string | null;
  status: 'done' | 'now' | 'next' | 'skipped';
  firmwareState: string | null;
  lightPollutionFilter: boolean;
  /** Minutes after the telescope's local midnight of the plan's date; past 1440 is after midnight. */
  startMinute: number | null;
  durationMinutes: number | null;
  stackedFrames: number | null;
  integrationSeconds: number | null;
  altitudeNow: number | null;
  rising: boolean | null;
}

/** Mirrors PlanView in server/lib/seestar/native/planView.ts. */
export interface TelescopePlanView {
  name: string | null;
  date: string | null;
  autofocus: boolean;
  goHomeWhenDone: boolean;
  targets: TelescopePlanTargetView[];
  currentIndex: number | null;
}

export interface TelescopePlanState { state: string | null; plan: unknown; view?: TelescopePlanView }

export const startTelescopePlan = (req: { telescopeId: string; sessionIds: number[]; lightPollutionFilter?: boolean; autofocus?: boolean; parkWhenDone?: boolean; focusGuard?: boolean; dewHeater?: boolean; exposureS?: number }) =>
  post<TelescopePlanResult>('/telescope-plan', { ...req });
export const getTelescopePlan = (telescopeId: string) => fetchJSON<TelescopePlanState | null>(`/plan-runs/telescope-plan/${encodeURIComponent(telescopeId)}`);
export const stopTelescopePlan = (telescopeId: string) => post<{ stopped: boolean }>(`/telescope-plan/${encodeURIComponent(telescopeId)}/stop`);
