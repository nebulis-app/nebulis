/**
 * The Planets tab of the planner's target list: the seven planets, how each does tonight (how high, when, how bright, how
 * big) and the next nights it clears the site's floor.
 *
 * A planet that clears the floor tonight is a target like any other: drag its card onto the timeline, add it, or open its
 * details. Its block takes the planet's position at the block's middle, as a comet's does. One under the floor all night
 * says when it is next high enough, so "can I shoot Saturn this week" has an answer without leaving the planner.
 */
import { useDraggable } from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';
import { Check, Info, Loader2, Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { BodyNight, PlanetEntry, PlanetsResponse, PlannerTarget } from '../../lib/api/planner';
import type { LibraryDragData } from './dragData';
import { formatHm } from '../../lib/timeFormat';
import { planetMatches, planetStatusLine } from '../../lib/planetStatus';
import { dayLabel } from '../../lib/cometStatus';

/** Nights shown per planet. */
const NIGHTS_SHOWN = 5;

export function PlanetsPanel({ data, loading, isDark, observerTimezone, query, scheduledIds, onQuickAdd, onShowDetails }: {
  data: PlanetsResponse | undefined;
  loading: boolean;
  isDark: boolean;
  observerTimezone?: string;
  query: string;
  scheduledIds: ReadonlySet<string>;
  onQuickAdd?: (target: PlannerTarget) => void;
  onShowDetails: (target: PlannerTarget) => void;
}) {
  const { t } = useTranslation('planner');
  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';
  const shown = data?.bodies.filter(entry => planetMatches(entry, query)) ?? [];

  return (
    <div className="space-y-2 p-3" data-planets-panel>
      {loading && !data && (
        <p className={`flex items-center gap-1.5 text-xs ${subtle}`}>
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          {t('planets.loading')}
        </p>
      )}
      {data && !data.locationSet && <p className={`text-xs ${subtle}`}>{t('planets.noLocation')}</p>}
      {data && data.bodies.length > 0 && shown.length === 0 && <p className={`text-xs ${subtle}`}>{t('libraryPanel.noTargetsMatch')}</p>}
      {shown.map(entry => (
        <PlanetCard
          key={entry.body.id}
          entry={entry}
          isDark={isDark}
          observerTimezone={observerTimezone}
          isScheduled={scheduledIds.has(entry.body.designation)}
          onQuickAdd={onQuickAdd}
          onShowDetails={onShowDetails}
        />
      ))}
      {data && data.locationSet && query === '' && <p className={`px-0.5 pt-1 text-xs ${subtle}`}>{t('planets.note')}</p>}
    </div>
  );
}

function PlanetCard({ entry, isDark, observerTimezone, isScheduled, onQuickAdd, onShowDetails }: {
  entry: PlanetEntry;
  isDark: boolean;
  observerTimezone?: string;
  isScheduled: boolean;
  onQuickAdd?: (target: PlannerTarget) => void;
  onShowDetails: (target: PlannerTarget) => void;
}) {
  const { t } = useTranslation('planner');
  const target = entry.target;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `planet:${entry.body.id}`,
    disabled: !target,
    data: target
      ? { kind: 'library', objectId: target.id, objectName: target.name, ra: target.ra, dec: target.dec } satisfies LibraryDragData
      : undefined,
  });

  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';
  const card = isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-200 bg-slate-50';
  const round = `-my-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${subtle} transition hover:bg-black/10`;
  const noDrag = (e: { stopPropagation: () => void }) => e.stopPropagation();

  return (
    <div
      ref={setNodeRef}
      {...(target ? { ...listeners, ...attributes } : {})}
      className={`rounded-xl border p-2.5 text-xs ${card} ${target ? 'cursor-grab active:cursor-grabbing' : 'opacity-80'} ${isDragging ? 'opacity-40' : ''}`}
      data-planet={entry.body.id}
    >
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-medium">{t(`planets.name.${entry.body.id}`)}</div>
          <div className={`flex flex-wrap items-center gap-x-2 ${subtle}`}>
            <span>{t('planets.kind')}</span>
            {entry.body.libraryObjectId && (
              <Link to={`/object/${encodeURIComponent(entry.body.libraryObjectId)}`} onPointerDown={noDrag} className="text-accent-500 hover:underline">
                {t('comets.inLibrary')}
              </Link>
            )}
          </div>
        </div>
        {target && (
          <button
            type="button"
            onClick={() => onShowDetails(target)}
            onPointerDown={noDrag}
            aria-label={t('libraryPanel.showDetailsFor', { name: target.name })}
            title={t('libraryPanel.showDetails')}
            className={round}
          >
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
        {target && onQuickAdd && (
          <button
            type="button"
            onClick={() => onQuickAdd(target)}
            onPointerDown={noDrag}
            aria-label={t('libraryPanel.addToSchedule', { name: target.name })}
            title={isScheduled ? t('libraryPanel.alreadyScheduled') : t('libraryPanel.scheduleAtHighest')}
            className={`-my-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ring-1 ring-inset transition ${
              isScheduled
                ? isDark
                  ? 'bg-emerald-500/15 text-emerald-400 ring-emerald-500/25 hover:bg-emerald-500/25'
                  : 'bg-emerald-600/10 text-emerald-700 ring-emerald-600/25 hover:bg-emerald-600/20'
                : isDark
                  ? 'text-slate-300 ring-slate-600 hover:bg-accent-500 hover:text-slate-950 hover:ring-accent-500'
                  : 'text-slate-600 ring-slate-300 hover:bg-accent-500 hover:text-white hover:ring-accent-500'
            }`}
          >
            {isScheduled ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        )}
      </div>
      <p className="mt-1.5">{planetStatusLine(entry, t, observerTimezone)}</p>
      <PlanetNights nights={entry.nights} isDark={isDark} observerTimezone={observerTimezone} />
    </div>
  );
}

/** The next nights it clears the floor, as small chips with the height it reaches. */
function PlanetNights({ nights, isDark, observerTimezone }: { nights: BodyNight[]; isDark: boolean; observerTimezone?: string }) {
  const { t } = useTranslation('planner');
  const shown = nights.filter(n => n.observable).slice(0, NIGHTS_SHOWN);
  if (shown.length === 0) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1" aria-label={t('planets.bestNights')}>
      {shown.map(n => (
        <span
          key={n.start}
          className={`rounded-full px-1.5 py-0.5 text-[0.625rem] font-medium tabular-nums ${isDark ? 'bg-emerald-500/10 text-emerald-300' : 'bg-emerald-50 text-emerald-700'}`}
          title={n.bestTime ? t('planets.nightTitle', { time: formatHm(new Date(n.bestTime), observerTimezone) }) : undefined}
        >
          {dayLabel(n.start, observerTimezone)} · {Math.round(n.maxAlt ?? 0)}°
        </span>
      ))}
    </div>
  );
}
