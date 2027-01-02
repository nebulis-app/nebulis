import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { NotebookPen, Loader2, Printer } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { PageHeader } from '../components/ui/PageHeader';
import { Button } from '../components/ui/Button';
import { QueryFailure } from '../components/ui/QueryFailure';
import { failedQueries } from '../lib/failedQuery';
import { getInputClass } from '../components/ui/formClasses';
import { DateField } from '../components/ui/DateField';
import { formatDate } from '../lib/formatLocale';
import { JOURNAL_KINDS, listJournal, type JournalKind } from '../lib/api/journal';
import { getObservations } from '../lib/api/observations';
import { JOURNAL_QUERY_KEY, byTime, nightOf, objectsByNight } from '../lib/logbook';
import { LogbookComposer, LogbookEntryRow } from '../components/logbook/LogbookParts';

const nightTitle = (night: string) => formatDate(new Date(`${night}T12:00:00`), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Every night's logbook in one place, newest night first: what was seen and what went wrong, to find the nights the
 * rotator stuck again or the nights it was cold. Filter by kind and search the text; log an event for any night.
 */
export function Logbook() {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const [kind, setKind] = useState<JournalKind | 'all'>('all');
  const [search, setSearch] = useState('');
  const [night, setNight] = useState(() => nightOf(new Date()));
  const navigate = useNavigate();
  const printHref = () => {
    const p = new URLSearchParams();
    if (kind !== 'all') p.set('kind', kind);
    if (search.trim()) p.set('q', search.trim());
    return `/print/logbook${p.size ? `?${p}` : ''}`;
  };
  const query = useQuery({
    queryKey: [...JOURNAL_QUERY_KEY, 'all', kind],
    queryFn: () => listJournal(kind === 'all' ? {} : { kind }),
    staleTime: 30_000,
  });
  // What was imaged each night, from the same list (and cache) as the Observations page: an entry about the whole
  // night then leads to every object of it.
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const imaged = useMemo(() => objectsByNight(observations.data ?? []), [observations.data]);
  const nameOf = (night: string, id: string) => imaged.get(night)?.find(o => o.objectId === id)?.objectName ?? id;
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const input = getInputClass(isDark);
  const link = isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-700';

  const nights = useMemo(() => {
    const words = search.trim().toLowerCase();
    // A comment on one picture belongs to that picture, not to the night's logbook.
    const matching = (query.data ?? []).filter(e => !e.filePath).filter(e => !words
      || `${e.title}\n${e.body}\n${e.objectId ?? ''}`.toLowerCase().includes(words));
    const byNight = new Map<string, typeof matching>();
    for (const e of matching) byNight.set(e.night, [...(byNight.get(e.night) ?? []), e]);
    return [...byNight].sort(([a], [b]) => b.localeCompare(a)).map(([n, list]) => ({ night: n, entries: byTime(list) }));
  }, [query.data, search]);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('logbook.pageTitle')}
        subtitle={t('logbook.pageSubtitle')}
        icon={NotebookPen}
        actions={(
          // The logbook as it is filtered here, on paper or as a PDF.
          <Button variant="secondary" onClick={() => navigate(printHref())}>
            <Printer className="h-4 w-4" />
            {t('observationDetail.hero.print')}
          </Button>
        )}
      />

      {isAdmin && (
        <div className={`space-y-2 rounded-xl border p-3 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
          <label className="flex items-center gap-2 text-xs">
            <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('logbook.night')}</span>
            <DateField value={night} onChange={next => next && setNight(next)} className="!w-44 !px-2 !py-1" />
          </label>
          {/* Keyed by night, so the suggested time follows the night picked. */}
          <LogbookComposer key={night} night={night} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label={t('logbook.kindLabel')} className="flex gap-1">
          {(['all', ...JOURNAL_KINDS] as const).map(k => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={`rounded-full px-2.5 py-1 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                kind === k
                  ? isDark ? 'chip-selected bg-slate-700 text-slate-100' : 'bg-slate-800 text-white'
                  : isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
              }`}
            >
              {k === 'all' ? t('logbook.allKinds') : t(`logbook.kind.${k}`)}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('logbook.search')}
          aria-label={t('logbook.search')}
          className={`${input} !w-64 !py-1.5`}
        />
      </div>

      {query.isLoading ? (
        <Loader2 className={`h-5 w-5 animate-spin ${muted}`} />
      ) : failedQueries([query]).length > 0 ? (
        <QueryFailure queries={[query]} />
      ) : nights.length === 0 ? (
        <p className={`text-sm ${muted}`}>{t(search || kind !== 'all' ? 'logbook.noMatch' : 'logbook.emptyAll')}</p>
      ) : (
        <div className="space-y-4">
          {nights.map(({ night: n, entries }) => (
            <section key={n} className={`rounded-xl border px-4 py-3 ${isDark ? 'border-slate-800 bg-slate-900/40' : 'border-slate-200 bg-white'}`}>
              <h2 className={`text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{nightTitle(n)}</h2>
              {(imaged.get(n) ?? []).length > 0 && (
                <p className={`mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs ${muted}`}>
                  <span>{t('logbook.imaged')}</span>
                  {(imaged.get(n) ?? []).map(o => (
                    <Link key={o.objectId} to={`/observations/${encodeURIComponent(o.objectId)}/${encodeURIComponent(n)}?tab=logbook`} className={`font-medium ${link}`}>
                      {o.objectName}
                    </Link>
                  ))}
                </p>
              )}
              <ul className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
                {entries.map(e => (
                  <LogbookEntryRow
                    key={e.id}
                    entry={e}
                    night={n}
                    canEdit={isAdmin}
                    showObject={id => (
                      <Link to={`/observations/${encodeURIComponent(id)}/${encodeURIComponent(n)}?tab=logbook`} className="hover:underline">
                        {nameOf(n, id)}
                      </Link>
                    )}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
