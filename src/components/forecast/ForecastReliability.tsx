/**
 * Forecast against reality (GET /forecast/verification, jjmartres/nebulis#104): which weather model gets the clouds
 * right at this site, judged by the user's own frames.
 *
 * A sentence names the model that sees the clouds best and says how the default forecast does. Then one bar per model:
 * its skill (the mean of the cloudy hours it caught and the clear hours it called clear), on a scale where the middle
 * mark is chance, with the two counts under its name. Best match is not a bar of its own: the model it is at the site
 * carries a "default here" tag. The first visit fetches the past forecasts in the background, so the card says how far
 * that got. The same numbers are in a table for screen readers.
 */
import { useQuery, skipToken } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getForecastVerification, type ForecastVerification, type VerificationModel } from '../../lib/api/planner';

interface Props {
  siteId: string | null;
  isDark: boolean;
}

const pct = (v: number) => Math.round(v * 100);

/** The model's two counts: cloudy hours caught, clear hours called clear. */
function counts(m: VerificationModel) {
  return { caught: m.hits, cloudy: m.hits + m.misses, calledClear: m.correctClear, clear: m.correctClear + m.falseAlarms };
}

export function ForecastReliability({ siteId, isDark }: Props) {
  const { t } = useTranslation('forecast');
  const { data, isLoading, isError } = useQuery({
    queryKey: ['forecast-verification', siteId],
    queryFn: siteId ? () => getForecastVerification(siteId) : skipToken,
    staleTime: 30 * 60_000,
    retry: 1,
    // While the past forecasts are being fetched, look again every few seconds; then not at all.
    refetchInterval: q => ((q.state.data as ForecastVerification | undefined)?.loading ? 4000 : false),
  });

  const surface = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const body = isDark ? 'text-slate-300' : 'text-slate-600';
  const primary = isDark ? 'text-slate-100' : 'text-slate-800';
  const track = isDark ? 'bg-slate-800' : 'bg-slate-100';
  const plain = isDark ? 'bg-slate-500' : 'bg-slate-400';
  const accentText = isDark ? 'text-accent-400' : 'text-accent-600';

  if (!siteId) return null;
  const usable = !!data && Array.isArray(data.models) && Array.isArray(data.nights);
  // A server without the route, or a site without coordinates: nothing to show.
  if (isError || (!isLoading && !usable)) return null;

  const blend = usable ? data.models.find(m => m.model === 'best_match') ?? null : null;
  const defaultModel = blend?.sameAs ?? null;
  const rows = usable ? data.models.filter(m => m.model !== 'best_match') : [];
  const judged = rows.filter(m => m.skill !== null).sort((a, b) => b.skill! - a.skill!);
  const best = usable ? rows.find(m => m.model === data.best) ?? null : null;
  const nights = usable ? data.nights.length : 0;

  const headline = (): string | null => {
    if (!usable || !best || best.skill === null) return null;
    const c = counts(best);
    const lines = [t('reliability.best', { model: best.label, caught: c.caught, cloudy: c.cloudy, clearPct: Math.round((c.calledClear / Math.max(1, c.clear)) * 100) })];
    if (blend?.skill != null) {
      const name = defaultModel ? rows.find(m => m.model === defaultModel)?.label ?? blend.label : blend.label;
      if (defaultModel === best.model) lines.push(t('reliability.defaultIsBest'));
      else lines.push(t(blend.skill <= 0.5 ? 'reliability.defaultChance' : 'reliability.defaultScore', { model: name, skill: pct(blend.skill) }));
    }
    return lines.join(' ');
  };

  return (
    <section className={`rounded-2xl border p-5 ${surface}`} aria-labelledby="forecast-reliability-title">
      <h2 id="forecast-reliability-title" className={`font-display text-lg font-semibold ${primary}`}>
        {t('reliability.title')}
      </h2>

      {isLoading && <p className={`mt-2 text-sm ${muted}`}>{t('reliability.loading')}</p>}

      {usable && (
        <>
          {headline() && <p className={`mt-1 text-sm ${body}`}>{headline()}</p>}
          {!headline() && data.hours === 0 && !data.loading && <p className={`mt-2 text-sm ${muted}`}>{t('reliability.empty')}</p>}
          {!headline() && data.hours > 0 && !data.loading && (
            <p className={`mt-2 text-sm ${muted}`}>{t('reliability.notEnough', { count: nights, hours: data.hours, cloudy: data.cloudyHours })}</p>
          )}
          {data.loading && (
            <p className={`mt-2 text-sm ${muted}`} role="status">{t('reliability.fetching', { done: data.loading.done, total: data.loading.total })}</p>
          )}

          {judged.length > 0 && (
            <ul className="mt-5 space-y-3" aria-hidden="true">
              {judged.map(m => {
                const c = counts(m);
                const isBest = m.model === data.best;
                return (
                  <li key={m.model} className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)_3rem] items-center gap-3">
                    <div className="min-w-0">
                      <div className={`truncate text-sm font-medium ${isBest ? accentText : primary}`}>
                        {m.label}
                        {m.model === defaultModel && <span className={`ml-1.5 text-xs font-normal ${muted}`}>{t('reliability.defaultTag')}</span>}
                      </div>
                      <div className={`text-xs ${muted}`}>{t('reliability.counts', c)}</div>
                    </div>
                    <div className={`relative h-3 rounded-full ${track}`}>
                      <div className={`h-3 rounded-full ${isBest ? 'bg-accent-500' : plain}`} style={{ width: `${pct(m.skill!)}%` }} />
                      <div className={`absolute inset-y-[-4px] left-1/2 w-px ${isDark ? 'bg-slate-300/70' : 'bg-slate-500/70'}`} />
                    </div>
                    <div className={`text-right text-sm tabular-nums ${isBest ? `font-semibold ${accentText}` : body}`}>{pct(m.skill!)}%</div>
                  </li>
                );
              })}
              <li className="grid grid-cols-[minmax(0,14rem)_minmax(0,1fr)_3rem] gap-3">
                <span />
                <span className={`text-center text-[0.6875rem] ${muted}`}>{t('reliability.chance')}</span>
                <span />
              </li>
            </ul>
          )}

          {judged.length > 0 && (
            <table className="sr-only">
              <caption>{t('reliability.title')}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('reliability.colModel')}</th>
                  <th scope="col">{t('reliability.colSkill')}</th>
                  <th scope="col">{t('reliability.colCaught')}</th>
                  <th scope="col">{t('reliability.colCalledClear')}</th>
                </tr>
              </thead>
              <tbody>
                {judged.map(m => {
                  const c = counts(m);
                  return (
                    <tr key={m.model}>
                      <th scope="row">{m.label}{m.model === defaultModel ? ` (${t('reliability.defaultTag')})` : ''}</th>
                      <td>{pct(m.skill!)}%</td>
                      <td>{c.caught} / {c.cloudy}</td>
                      <td>{c.calledClear} / {c.clear}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {data.hours > 0 && (
            <p className={`mt-4 text-xs ${muted}`}>
              {t('reliability.source', { count: nights, hours: data.hours, cloudy: data.cloudyHours, cloud: data.maxCloudCover })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
