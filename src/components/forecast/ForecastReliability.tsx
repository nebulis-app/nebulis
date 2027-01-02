/**
 * Which weather model gets the clouds right at this site, judged by the user's own frames (GET /forecast/verification).
 *
 * A sentence names the model that sees the clouds best and says how the forecast this page uses does. Then one bar per
 * model: the mean of the cloudy hours it caught and the clear hours it called clear, with a mark at 50 %, which is chance.
 * The forecast this page uses is the average of the six, and carries a tag. The first visit fetches the past forecasts in the background and says how far
 * that got.
 */
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getForecastVerification, type VerificationModel } from '../../lib/api/planner';
import { BEST_MATCH, modelName, usedModel } from '../../lib/forecastVerification';
import { QueryFailure } from '../ui/QueryFailure';

interface Props {
  siteId: string | null;
  isDark: boolean;
}

const pct = (v: number) => Math.round(v * 100);
const CHANCE = 0.5;

/** The model's two counts: cloudy hours caught, clear hours called clear. */
const counts = (m: VerificationModel) => ({ caught: m.hits, cloudy: m.hits + m.misses, calledClear: m.correctClear, clear: m.correctClear + m.falseAlarms });

export function ForecastReliability({ siteId, isDark }: Props) {
  const { t } = useTranslation('forecast');
  const query = useQuery({
    queryKey: ['forecast-verification', siteId],
    queryFn: () => getForecastVerification(siteId),
    staleTime: 30 * 60_000,
    retry: 1,
    // While the past forecasts are being fetched, look again every few seconds; then not at all.
    refetchInterval: q => (q.state.data?.loading ? 4000 : false),
  });
  const data = query.data && Array.isArray(query.data.models) ? query.data : undefined;

  const surface = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const secondary = isDark ? 'text-slate-300' : 'text-slate-600';
  const primary = isDark ? 'text-slate-100' : 'text-slate-800';
  const track = isDark ? 'bg-slate-800/60' : 'bg-slate-100';

  const used = data ? usedModel(data) : BEST_MATCH;
  const nameOf = (id: string) => modelName(id, t);
  const judged = (data?.models ?? [])
    .flatMap(m => (m.skill !== null && (m.model !== BEST_MATCH || used === BEST_MATCH) ? [{ ...m, skill: m.skill }] : []))
    .sort((a, b) => b.skill - a.skill);
  const best = judged.find(m => m.model === data?.best);
  const usedScore = judged.find(m => m.model === used);

  const usedLine = () => (usedScore
    ? [t(usedScore.skill <= CHANCE ? 'reliability.usedChance' : 'reliability.usedScore', { model: nameOf(used), skill: pct(usedScore.skill) })]
    : []);
  const headline = (): string | null => {
    if (!best) {
      if (judged.length === 0) return null;
      return judged.every(m => m.skill <= CHANCE) ? t('reliability.noneGood') : [t('reliability.noWinner'), ...usedLine()].join(' ');
    }
    if (best.skill <= CHANCE) return t('reliability.noneGood');
    const c = counts(best);
    const lines = [t('reliability.best', { model: nameOf(best.model), caught: c.caught, cloudy: c.cloudy, clearPct: pct(c.calledClear / Math.max(1, c.clear)) })];
    if (best.model === used) lines.push(t('reliability.usedIsBest'));
    else lines.push(...usedLine());
    return lines.join(' ');
  };
  const line = headline();

  return (
    <section className={`rounded-2xl border p-5 ${surface}`} aria-labelledby="forecast-reliability-title">
      <h2 id="forecast-reliability-title" className={`font-display text-lg font-semibold ${primary}`}>{t('reliability.title')}</h2>

      {query.isLoading && <p className={`mt-2 text-sm ${muted}`}>{t('reliability.loading')}</p>}
      <QueryFailure queries={[query]} compact />

      {data && (
        <>
          {line && <p className={`mt-1 text-sm ${secondary}`}>{line}</p>}
          {data.hours === 0 && <p className={`mt-2 text-sm ${muted}`}>{t('reliability.empty')}</p>}
          {data.loading && (
            <p className={`mt-2 text-sm ${muted}`} role="status">{t('reliability.fetching', { done: data.loading.done, total: data.loading.total })}</p>
          )}
          {data.fetchFailed && !data.loading && <p className={`mt-2 text-sm ${muted}`}>{t('reliability.fetchFailed')}</p>}
          {!line && data.hours > 0 && !data.loading && !data.fetchFailed && (
            <p className={`mt-2 text-sm ${muted}`}>{t('reliability.notEnough', { count: data.nights, hours: data.hours, cloudy: data.cloudyHours })}</p>
          )}

          {judged.length > 0 && (
            <>
              <ul className="mt-5 space-y-4 sm:space-y-3" aria-hidden="true">
                {judged.map(m => (
                  <li key={m.model} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[15rem_minmax(0,1fr)_3rem]">
                    <div className="min-w-0">
                      <div className={`text-sm ${primary} ${m === best ? 'font-semibold' : 'font-medium'}`}>
                        {nameOf(m.model)}
                        {m.model === used && <span className={`ml-1.5 text-xs font-normal ${muted}`}>{t('reliability.usedTag')}</span>}
                      </div>
                      <div className={`text-xs ${muted}`}>{t('reliability.counts', counts(m))}</div>
                    </div>
                    <div className={`relative order-last col-span-2 h-3 rounded-full sm:order-none sm:col-span-1 ${track}`}>
                      <div className="chart-bar h-3 rounded-full" style={{ width: `${pct(m.skill)}%`, opacity: m === best ? 1 : 0.5 }} />
                      <div className={`absolute -inset-y-1 left-1/2 w-px ${isDark ? 'bg-slate-300' : 'bg-slate-600'}`} />
                    </div>
                    <div className={`text-right font-display text-sm tabular-nums ${m === best ? `font-semibold ${primary}` : secondary}`}>{pct(m.skill)}%</div>
                  </li>
                ))}
                <li className="grid sm:grid-cols-[15rem_minmax(0,1fr)_3rem] sm:gap-x-4">
                  <span className={`text-center text-[0.6875rem] sm:col-start-2 ${muted}`}>{t('reliability.chance')}</span>
                </li>
              </ul>

              {/* The wrapper carries sr-only, not the table: a table ignores the 1px width and stretches the page. */}
              <div className="sr-only">
                <table>
                  <caption>{t('reliability.title')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('reliability.colModel')}</th>
                      <th scope="col">{t('reliability.colScore')}</th>
                      <th scope="col">{t('reliability.colCaught')}</th>
                      <th scope="col">{t('reliability.colCalledClear')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {judged.map(m => {
                      const c = counts(m);
                      return (
                        <tr key={m.model}>
                          <th scope="row">{nameOf(m.model)}{m.model === used ? ` (${t('reliability.usedTag')})` : ''}</th>
                          <td>{pct(m.skill)}%</td>
                          <td>{c.caught} / {c.cloudy}</td>
                          <td>{c.calledClear} / {c.clear}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <p className={`mt-4 text-xs ${muted}`}>{t('reliability.source', { count: data.nights, hours: data.hours })}</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
