/** The rig's trends in words (lib/rigInsights.ts): what changed, what it probably means, and what to do about it. */
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { formatDate } from '../../lib/formatLocale';
import type { Insight } from '../../lib/rigInsights';

const ICONS = { warn: AlertTriangle, good: CheckCircle2, info: Info } as const;
const TONE = { warn: 'text-amber-500', good: 'text-emerald-500', info: 'text-sky-500' } as const;

export function RigInsights({ insights }: { insights: Insight[] }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-900';
  const vars = (i: Insight) => ({
    ...i.vars,
    ...(typeof i.vars.kind === 'string' ? { kind: t(`rigTrends.maintenance.kinds.${i.vars.kind}`) } : {}),
    ...(typeof i.vars.date === 'string' ? { date: formatDate(new Date(`${i.vars.date}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric' }) } : {}),
  });
  return (
    <section
      aria-labelledby="insights-title"
      className={`space-y-3 rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}
      data-testid="rig-insights"
    >
      <div>
        <h2 id="insights-title" className={`text-sm font-semibold ${strong}`}>{t('rigTrends.insights.title')}</h2>
        <p className={`text-xs ${muted}`}>{t('rigTrends.insights.intro')}</p>
      </div>
      {insights.length === 0
        ? <p className={`text-sm ${muted}`}>{t('rigTrends.insights.none')}</p>
        : (
          <ul className="space-y-3">
            {insights.map((i, k) => {
              const Icon = ICONS[i.level];
              const v = vars(i);
              return (
                <li key={`${i.key}-${k}`} className="flex gap-3">
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${TONE[i.level]}`} aria-hidden="true" />
                  <div className="min-w-0 text-sm">
                    <p className={`font-medium ${strong}`}>
                      {t(`rigTrends.insights.${i.key}.title`, v)}
                      {typeof i.vars.train === 'string' && i.vars.train && <span className={`ml-2 text-xs font-normal ${muted}`}>{i.vars.train}</span>}
                    </p>
                    <p className={muted}>{t(`rigTrends.insights.${i.key}.body`, v)}</p>
                    <p className={isDark ? 'text-slate-300' : 'text-slate-700'}>
                      <span className="font-medium">{t('rigTrends.insights.todo')}</span> {t(`rigTrends.insights.${i.key}.advice`, v)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
    </section>
  );
}
