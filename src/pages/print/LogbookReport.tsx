import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { JOURNAL_KINDS, listJournal, type JournalKind } from '../../lib/api/journal';
import { getObservations } from '../../lib/api/observations';
import { byTime, clockLabel, objectsByNight } from '../../lib/logbook';
import { dateFromKey } from '../../lib/nightWindow';
import { formatDate } from '../../lib/formatLocale';
import { PrintDocument, PrintMark, PrintSection, PrintTable } from '../../components/print/PrintDocument';

const nightTitle = (night: string) => formatDate(dateFromKey(night), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** The Logbook page on paper, with the same kind and search it was opened with (`?kind=&q=`). */
export function LogbookReport() {
  const { t } = useTranslation('observations');
  const [params] = useSearchParams();
  const kindParam = params.get('kind');
  const kind = (JOURNAL_KINDS as string[]).includes(kindParam ?? '') ? (kindParam as JournalKind) : null;
  const search = (params.get('q') ?? '').trim().toLowerCase();
  const query = useQuery({ queryKey: ['journal', 'all', kind ?? 'all'], queryFn: () => listJournal(kind ? { kind } : {}) });
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const imaged = useMemo(() => objectsByNight(observations.data ?? []), [observations.data]);

  const entries = query.data;
  const nights = useMemo(() => {
    const byNight = new Map<string, NonNullable<typeof entries>>();
    for (const e of entries ?? []) {
      if (search && !`${e.title}\n${e.body}\n${e.objectId ?? ''}`.toLowerCase().includes(search)) continue;
      byNight.set(e.night, [...(byNight.get(e.night) ?? []), e]);
    }
    return [...byNight].sort(([a], [b]) => b.localeCompare(a)).map(([night, list]) => ({ night, entries: byTime(list) }));
  }, [entries, search]);

  const filters = [kind ? t(`logbook.kind.${kind}`) : null, search ? `« ${params.get('q')} »` : null].filter(Boolean).join(' · ');

  return (
    <PrintDocument loading={query.isLoading} waiting={observations.isLoading} needs={[query]} title={t('logbook.pageTitle')} subtitle={filters || t('logbook.pageSubtitle')}>
      {nights.length === 0 && <p className="text-slate-500">{t('logbook.noMatch')}</p>}
      {nights.map(({ night, entries }) => {
        const objects = imaged.get(night) ?? [];
        const nameOf = (id: string) => objects.find(o => o.objectId === id)?.objectName ?? id;
        return (
          <PrintSection key={night} title={nightTitle(night)}>
            {objects.length > 0 && <p className="mb-1 text-[9pt] text-slate-600">{t('logbook.imaged')} {objects.map(o => o.objectName).join(', ')}</p>}
            <PrintTable
              head={[t('logbook.time'), t('logbook.kindLabel'), t('logbook.text')]}
              rows={entries.map(e => [
                <span key="t" className="tabular-nums">{clockLabel(e)}</span>,
                <PrintMark key="k" tone={e.kind ?? 'note'}>{t(`logbook.kind.${e.kind ?? 'note'}`)}</PrintMark>,
                <span key="b" className="whitespace-pre-line">
                  {[e.title, e.body].filter(Boolean).join('\n')}
                  {e.objectId && <span className="block text-[8pt] text-slate-500">{nameOf(e.objectId)}</span>}
                </span>,
              ])}
            />
          </PrintSection>
        );
      })}
    </PrintDocument>
  );
}
