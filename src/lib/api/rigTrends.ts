/** A rig's trends across nights and its maintenance log (server/lib/rigTrends.ts, server/lib/telescopeMaintenance.ts). */
import { fetchJSON } from './client';

export const MAINTENANCE_KINDS = ['cleaning', 'collimation', 'filter', 'camera', 'balance', 'focuser', 'other'] as const;
export type MaintenanceKind = typeof MAINTENANCE_KINDS[number];

export interface MaintenanceEntry {
  id: string;
  telescopeId: string;
  date: string;
  kind: MaintenanceKind;
  note: string;
  night: string | null;
  createdAt: string;
}

export interface MaintenanceInput {
  date: string;
  kind: MaintenanceKind;
  note: string;
  night?: string | null;
}

export const TREND_FLAGS = ['soft', 'spots', 'clouds', 'trails'] as const;
export type TrendFlag = typeof TREND_FLAGS[number];

export interface TrendNight {
  night: string;
  configId: string | null;
  focalMm: number | null;
  frames: {
    count: number;
    fwhmArcsec: number | null;
    elongation: number | null;
    stars: number | null;
    score: number | null;
    bad: number;
    flags: Record<TrendFlag, number>;
  } | null;
  weather: { humidity: number | null; temperature: number | null; dewPoint: number | null } | null;
  guiding: { rmsArcsec: number; frames: number; dropped: number; losses: number } | null;
}

export interface FocusPoint {
  /** ASIAIR: the focuser's temperature. Seestar (a session logged from Control): the forecast air temperature. */
  source: 'asiair' | 'seestar';
  night: string;
  configId: string | null;
  at: string;
  position: number;
  temperatureC: number | null;
  bestSize: number | null;
}

export interface RigTrends {
  telescopeId: string;
  configs: Array<{ id: string; name: string; focalLengthMm: number }>;
  nights: TrendNight[];
  focus: { points: FocusPoint[]; fits: Array<{ configId: string | null; slope: number; intercept: number; r2: number; points: number }> };
  maintenance: MaintenanceEntry[];
}

const base = (telescopeId: string) => `/telescopes/${encodeURIComponent(telescopeId)}`;

export const rigTrendsKey = (telescopeId: string) => ['rig-trends', telescopeId] as const;

export const getRigTrends = (telescopeId: string) => fetchJSON<RigTrends>(`${base(telescopeId)}/trends`);

export const addMaintenance = (telescopeId: string, input: MaintenanceInput) =>
  fetchJSON<MaintenanceEntry>(`${base(telescopeId)}/maintenance`, { method: 'POST', body: JSON.stringify(input) });

export const updateMaintenance = (telescopeId: string, id: string, input: Partial<MaintenanceInput>) =>
  fetchJSON<MaintenanceEntry>(`${base(telescopeId)}/maintenance/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(input) });

export const deleteMaintenance = (telescopeId: string, id: string) =>
  fetchJSON<{ deleted: boolean }>(`${base(telescopeId)}/maintenance/${encodeURIComponent(id)}`, { method: 'DELETE' });
