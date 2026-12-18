import { Link } from 'react-router-dom';
import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { MapPin, RefreshCw } from 'lucide-react';
import { fetchLocationName } from '../../lib/api/catalog';
import type { ObservingSite } from '../../lib/api/sites';
import { useBortleDetect } from '../forecast/useBortleDetect';

/** Bortle 1 (dark site) to 9 (inner city). */
const STEPS = ['bg-emerald-300', 'bg-emerald-400', 'bg-emerald-500', 'bg-blue-400', 'bg-blue-500', 'bg-amber-400', 'bg-amber-500', 'bg-orange-500', 'bg-red-500'];

/** "City, ST" for the site's coordinates, or the site's own name when no city is found. Null until the answer is in. */
function usePlaceName(site: ObservingSite | null): string | null {
  const latitude = site?.latitude ?? null;
  const longitude = site?.longitude ?? null;
  const { data } = useQuery({
    queryKey: ['location-name', latitude, longitude],
    queryFn: ({ signal }) => fetchLocationName(latitude!, longitude!, signal),
    enabled: latitude != null && longitude != null,
    staleTime: 60 * 60 * 1000,
  });
  return data === undefined ? null : data ?? site?.name ?? null;
}

export function LightPollutionWidget({ site, tall }: { site: ObservingSite | null; tall: boolean }) {
  const { t } = useTranslation(['forecast', 'home']);
  const { bortleClass, hasCoords, canDetect, detect } = useBortleDetect(site);
  const place = usePlaceName(site);

  const sub = detect.isError
    ? t('tonightHero.bortleFailed')
    : bortleClass != null
      ? t(`tonightHero.bortle.${bortleClass}`)
      : !hasCoords
        ? t('tonightHero.bortleNeedsLocation')
        : detect.isPending
          ? t('tonightHero.bortleDetecting')
          : t('tonightHero.bortleWaiting');

  // One row has no space for a line of its own, so the place follows the description there.
  const line = !tall && place ? `${sub} · ${place}` : sub;

  return (
    <div className={`flex h-full flex-col justify-center ${tall ? 'gap-2' : 'gap-1'}`}>
      <div className="flex items-center gap-2">
        <span className={`shrink-0 font-display font-semibold text-slate-100 ${tall ? 'text-2xl' : 'text-sm'}`}>
          {bortleClass != null ? t('tonightHero.bortleClass', { number: bortleClass }) : t('tonightHero.bortleNotSet')}
        </span>
        <span className={`min-w-0 text-[0.625rem] text-slate-400 ${tall ? 'line-clamp-2' : 'truncate'}`} title={line}>{line}</span>
        {canDetect && (
          <Tip text={t('tonightHero.detectLightPollution')} describe={false} className="ml-auto inline-flex shrink-0">
            <button
              type="button"
              onClick={() => detect.mutate()}
              disabled={detect.isPending}
              aria-label={t('tonightHero.detectLightPollution')}
              className="grid h-6 w-6 pointer-coarse:h-9 pointer-coarse:w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-800 hover:text-slate-200 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${detect.isPending ? 'animate-spin' : ''}`} />
            </button>
          </Tip>
        )}
      </div>
      {tall && place && (
        <div className="flex items-center gap-1 text-[0.6875rem] text-slate-400">
          <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span className="truncate" title={place}>{place}</span>
        </div>
      )}
      <div className="flex gap-0.5" aria-hidden="true">
        {STEPS.map((color, i) => (
          <span key={color} className={`flex-1 rounded-full ${color} ${tall ? 'h-2' : 'h-1'} ${bortleClass === i + 1 ? '' : 'opacity-25'}`} />
        ))}
      </div>
      {tall && (
        <div className="flex justify-between text-[0.6875rem] uppercase tracking-wide text-slate-500">
          <span>{t('widgets.lightPollution.dark', { ns: 'home' })}</span>
          <span>{t('widgets.lightPollution.bright', { ns: 'home' })}</span>
        </div>
      )}
      {!site && <Link to="/settings?tab=sky&section=sites" className="text-[0.6875rem] font-medium text-accent-500 hover:text-accent-400">{t('hero.noSite', { ns: 'home' })}</Link>}
    </div>
  );
}
