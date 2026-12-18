import { fetchJSON } from './client';

/** Mirrors server/lib/skyEvents.ts. */
export const SKY_EVENT_KINDS = [
  'moonPhase', 'meteorShower', 'lunarEclipse', 'solarEclipse', 'opposition', 'conjunction', 'elongation', 'season',
] as const;
export type SkyEventKind = (typeof SKY_EVENT_KINDS)[number];
export type SkyEventVerdict = 'good' | 'marginal' | 'poor' | 'unknown';
export type MoonInterference = 'none' | 'some' | 'severe';
export type GearNeed = 'solarFilter' | 'wideLens' | 'planetaryMode';

export interface SkyEvent {
  id: string;
  kind: SkyEventKind;
  title: string;
  peak: string;
  start?: string;
  end?: string;
  bodies: string[];
  details: Record<string, number | string>;
  local: {
    verdict: SkyEventVerdict;
    reason: string;
    bestTime?: string;
    altitudeDeg?: number;
    moonIllumination: number;
    moonInterference: MoonInterference;
    moonFreeHours?: number;
    night: string;
    forecastScore?: number;
  };
  tips: string[];
  gearNeeds: GearNeed[];
}

export interface SkyEventsResponse {
  validFrom: string;
  validUntil: string;
  site: { id: string | null; name: string; latitude: number; longitude: number; timezone: string };
  from: string;
  to: string;
  events: SkyEvent[];
}

/** Events in a date-key range, judged from the active site (or explicit coordinates). */
export const getSkyEvents = (opts: { siteId?: string | null; from?: string; to?: string; kinds?: SkyEventKind[] } = {}) => {
  const params = new URLSearchParams();
  if (opts.siteId) params.set('siteId', opts.siteId);
  if (opts.from) params.set('from', opts.from);
  if (opts.to) params.set('to', opts.to);
  if (opts.kinds?.length) params.set('kinds', opts.kinds.join(','));
  const qs = params.toString();
  return fetchJSON<SkyEventsResponse>(`/sky-events${qs ? `?${qs}` : ''}`);
};
