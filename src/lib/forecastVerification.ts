/** Forecast against reality (jjmartres/nebulis#104), client side: a night's forecast beside its frames. */
import type { ForecastVerification } from './api/planner';

const meanOf = (xs: number[]) => (xs.length === 0 ? null : Math.round(xs.reduce((a, b) => a + b, 0) / xs.length));

/** The night's line, or null when there is nothing to say. Pure, for tests. */
export function nightVerdict(data: ForecastVerification | undefined, night: string) {
  const entry = data?.nights?.find(n => n.night === night);
  if (!data || !entry || entry.hours.length === 0) return null;
  const blend = data.models.find(m => m.model === 'best_match');
  const used = blend?.sameAs ?? 'best_match';
  const wanted = [used, ...(data.best && data.best !== used ? [data.best] : [])];
  const forecasts = wanted.flatMap(id => {
    const cloud = meanOf(entry.hours.flatMap(h => (h.forecasts[id] != null ? [h.forecasts[id] as number] : [])));
    const label = data.models.find(m => m.model === id)?.label ?? id;
    return cloud === null ? [] : [{ id, label, cloud, used: id === used, best: id === data.best }];
  });
  return { hours: entry.hours.length, cloudy: entry.hours.filter(h => h.cloudy).length, forecasts, limit: data.maxCloudCover };
}
