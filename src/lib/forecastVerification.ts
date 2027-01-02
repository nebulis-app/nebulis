/** The weather models scored on the user's frames, client side: their names, and one night's forecast beside its frames. */
import type { ForecastVerification } from './api/planner';
import type { TFunc } from './forecastScore';

const MODEL_NAMES: Record<string, string> = {
  ecmwf_ifs025: 'ECMWF',
  icon_seamless: 'ICON',
  gfs_seamless: 'GFS',
  meteofrance_seamless: 'Météo-France',
  ukmo_seamless: 'UK Met Office',
  gem_seamless: 'GEM',
};
/** Open-Meteo's own pick: the forecast an older server shows. At most places it is one of the models above. */
export const BEST_MATCH = 'best_match';
/** The average of the models above: the forecast Nebulis shows. */
export const NEBULIS = 'nebulis';
/** A model's name. `t` is any namespace's; the two translated names live in forecast.json. */
export function modelName(id: string, t: TFunc): string {
  if (id === BEST_MATCH) return t('reliability.bestMatch', { ns: 'forecast' });
  if (id === NEBULIS) return t('reliability.nebulis', { ns: 'forecast' });
  return MODEL_NAMES[id] ?? id;
}

/** The model behind the forecast Nebulis shows at the site. */
export const usedModel = (data: ForecastVerification): string =>
  data.models.some(m => m.model === NEBULIS) ? NEBULIS : data.models.find(m => m.model === BEST_MATCH)?.sameAs ?? BEST_MATCH;

export interface NightVerdict {
  hours: number;
  cloudyHours: number;
  /** Mean day-ahead cloud cover over the hours with frames, percent: of the forecast used here, null when the archive has none. */
  used: number | null;
  /** The same of the model that does best here, unless that is the one used. */
  best: { model: string; cloud: number } | null;
}

/** The night's forecast against its frames, or null when there is nothing to compare. */
export function nightVerdict(data: ForecastVerification | undefined): NightVerdict | null {
  const hours = data?.night?.hours;
  if (!data || !hours?.length) return null;
  const cloudOf = (id: string) => {
    const xs = hours.flatMap(h => h.forecasts[id] ?? []);
    return xs.length === 0 ? null : Math.round(xs.reduce((a, b) => a + b, 0) / xs.length);
  };
  const usedId = usedModel(data);
  const used = cloudOf(usedId);
  const bestCloud = data.best !== null && data.best !== usedId ? cloudOf(data.best) : null;
  if (used === null && bestCloud === null) return null;
  return {
    hours: hours.length,
    cloudyHours: hours.filter(h => h.cloudy).length,
    used,
    best: data.best !== null && bestCloud !== null ? { model: data.best, cloud: bestCloud } : null,
  };
}
