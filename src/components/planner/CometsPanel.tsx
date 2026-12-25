/**
 * The Comets tab of the planner's target list: the comets and asteroids the planner follows, how each does tonight
 * and over the next two weeks, and the box to add one.
 *
 * Each card is the comet's one entry on this tab: drag it onto the timeline, add it, or open its details whenever
 * there is a position for tonight. Plan My Night and the other filters only get the ones that clear the floor.
 * Library comets are listed without being added: having imaged one is reason enough to follow it.
 */
import { useState } from 'react';
import { Tip } from '../ui/Tip';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useDraggable } from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';
import { Check, ExternalLink, Info, Loader2, Plus, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { addPlannerComet, removePlannerComet, type BodyNight, type CometEntry, type CometsResponse, type PlannerTarget } from '../../lib/api/planner';
import { ApiRequestError } from '../../lib/api/client';
import { cometIs, cometMatches, cometTarget } from '../../lib/cometPosition';
import type { LibraryDragData } from './dragData';
import { formatHm } from '../../lib/timeFormat';
import { useAuth } from '../../contexts/AuthContext';
import { cometStatusLine, dayLabel, jplLink } from '../../lib/cometStatus';

/** Nights shown per body, best first. */
const NIGHTS_SHOWN = 5;

export function CometsPanel({ data, loading, isDark, observerTimezone, query, formId, onAdded, scheduledIds, onQuickAdd, onShowDetails }: {
  data: CometsResponse | undefined;
  loading: boolean;
  isDark: boolean;
  observerTimezone?: string;
  /** The planner's search box, which is also where a comet to add is typed. */
  query: string;
  /** The id the search box names in its `form` attribute, so Enter there adds. */
  formId: string;
  /** Called once a comet is added, to empty the box. */
  onAdded: () => void;
  scheduledIds: ReadonlySet<string>;
  onQuickAdd?: (target: PlannerTarget) => void;
  onShowDetails: (target: PlannerTarget) => void;
}) {
  const { t } = useTranslation('planner');
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();
  // Kept with the text it was about, so it goes away as soon as something else is typed.
  const [error, setError] = useState<{ input: string; message: string } | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['planner-comets'] });
  const add = useMutation({
    mutationFn: (value: string) => addPlannerComet(value),
    onSuccess: () => { setError(null); onAdded(); void refresh(); },
    onError: (err: Error, input) => {
      const code = err instanceof ApiRequestError ? err.code : null;
      const message = code === 'NOT_FOUND' ? t('comets.notFound') : code === 'JPL_UNAVAILABLE' ? t('comets.unavailable') : err.message;
      setError({ input, message });
    },
  });
  const remove = useMutation({
    mutationFn: (entry: CometEntry) => removePlannerComet(entry.body.kind, entry.body.designation),
    onSuccess: () => void refresh(),
  });

  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';
  const shown = data?.bodies.filter(entry => cometMatches(entry, query)) ?? [];
  const canAdd = isAdmin && query !== '' && !!data?.enabled && !data.bodies.some(entry => cometIs(entry, query));

  return (
    <div className="space-y-2 p-3" data-comets-panel>
      {data && !data.enabled && <p className={`text-xs ${subtle}`}>{t('comets.disabled')}</p>}

      {canAdd && (
        <form id={formId} onSubmit={e => { e.preventDefault(); if (!add.isPending) add.mutate(query); }}>
          <button
            type="submit"
            disabled={add.isPending}
            className="inline-flex min-h-9 max-w-full items-center gap-1 rounded-lg bg-action px-3 py-1.5 text-xs font-semibold text-action-ink transition hover:bg-action-hover disabled:opacity-50"
          >
            {add.isPending
              ? <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
              : <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />}
            <span className="truncate">{t(add.isPending ? 'comets.checking' : 'comets.addNamed', { name: query })}</span>
          </button>
        </form>
      )}
      {error && error.input === query && <p className="text-xs text-red-500" role="alert">{error.message}</p>}

      {loading && !data && (
        <p className={`flex items-center gap-1.5 text-xs ${subtle}`}>
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          {t('comets.loading')}
        </p>
      )}

      {data && data.bodies.length > 0 && shown.length === 0 && !canAdd && <p className={`text-xs ${subtle}`}>{t('libraryPanel.noTargetsMatch')}</p>}

      {shown.map(entry => (
        <CometCard
          key={`${entry.body.kind}|${entry.body.designation}`}
          entry={entry}
          isDark={isDark}
          observerTimezone={observerTimezone}
          isScheduled={scheduledIds.has(entry.body.designation)}
          onQuickAdd={onQuickAdd}
          onShowDetails={onShowDetails}
          onRemove={isAdmin && entry.body.source === 'watchlist' ? () => remove.mutate(entry) : undefined}
        />
      ))}

      {data && query === '' && (
        <p className={`px-0.5 pt-1 text-xs ${subtle}`}>
          {t('comets.libraryNote')}{isAdmin && data.enabled && ` ${t('comets.addHint')}`}
        </p>
      )}
    </div>
  );
}

function CometCard({ entry, isDark, observerTimezone, isScheduled, onQuickAdd, onShowDetails, onRemove }: {
  entry: CometEntry;
  isDark: boolean;
  observerTimezone?: string;
  isScheduled: boolean;
  onQuickAdd?: (target: PlannerTarget) => void;
  onShowDetails: (target: PlannerTarget) => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation('planner');
  const target = cometTarget(entry);
  const { listeners, setNodeRef, isDragging } = useDraggable({
    id: `comet:${entry.body.designation}`,
    disabled: !target,
    data: target
      ? { kind: 'library', objectId: target.id, objectName: target.name, ra: target.ra, dec: target.dec } satisfies LibraryDragData
      : undefined,
  });

  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';
  const card = isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-200 bg-slate-50';
  const round = `-my-2 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${subtle} transition hover:bg-black/10`;
  // A press on a link or button inside the card is not the start of a drag.
  const noDrag = (e: { stopPropagation: () => void }) => e.stopPropagation();

  return (
    <div
      ref={setNodeRef}
      {...(target ? listeners : {})}
      data-planner-drag={target?.name}
      className={`rounded-xl border p-2.5 text-xs ${card} ${target ? 'cursor-grab active:cursor-grabbing' : ''} ${isDragging ? 'opacity-40' : ''}`}
      data-comet={entry.body.designation}
    >
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm font-medium">{entry.body.label}</div>
          <div className={`flex flex-wrap items-center gap-x-2 ${subtle}`}>
            {entry.body.label !== entry.body.designation && <span>{entry.body.designation}</span>}
            <span>{t(`comets.kind.${entry.body.kind}`)}</span>
            {entry.body.libraryObjectId && (
              <Link to={`/object/${encodeURIComponent(entry.body.libraryObjectId)}`} onPointerDown={noDrag} className="text-accent-500 hover:underline">
                {t('comets.inLibrary')}
              </Link>
            )}
          </div>
        </div>
        <Tip text={t('comets.jplTitle')} describe={false} className="inline-flex shrink-0">
          <a
            href={jplLink(entry.body.designation)}
            target="_blank"
            rel="noopener noreferrer"
            onPointerDown={noDrag}
            className={`-my-2 inline-flex h-9 shrink-0 items-center gap-1 px-1 ${subtle} hover:underline`}
          >
            JPL
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </Tip>
        {onRemove && (
          <Tip text={t('comets.remove', { name: entry.body.label })} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={onRemove}
              onPointerDown={noDrag}
              aria-label={t('comets.remove', { name: entry.body.label })}
              className={round}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Tip>
        )}
        {target && (
          <Tip text={t('libraryPanel.showDetails')} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={() => onShowDetails(target)}
              onPointerDown={noDrag}
              aria-label={t('libraryPanel.showDetailsFor', { name: target.name })}
              className={round}
            >
              <Info className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </Tip>
        )}
        {target && onQuickAdd && (
          <Tip text={isScheduled ? t('libraryPanel.alreadyScheduled') : t('libraryPanel.scheduleAtHighest')} describe={false} className="-my-2 inline-flex shrink-0">
            <button
              type="button"
              onClick={() => onQuickAdd(target)}
              onPointerDown={noDrag}
              aria-label={t('libraryPanel.addToSchedule', { name: target.name })}
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full ring-1 ring-inset transition ${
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
          </Tip>
        )}
      </div>
      <p className="mt-1.5">{cometStatusLine(entry, t, observerTimezone)}</p>
      <NightChips nights={entry.nights} isDark={isDark} observerTimezone={observerTimezone} />
    </div>
  );
}

/** The next nights it is observable, as small chips: amber when the Moon is close, red when it would wash it out. */
function NightChips({ nights, isDark, observerTimezone }: { nights: BodyNight[]; isDark: boolean; observerTimezone?: string }) {
  const { t } = useTranslation('planner');
  const shown = nights.filter(n => n.observable).slice(0, NIGHTS_SHOWN);
  if (shown.length === 0) return null;
  const tone = (n: BodyNight) => n.moonVerdict === 'warning'
    ? (isDark ? 'bg-red-500/15 text-red-300' : 'bg-red-50 text-red-700')
    : n.moonVerdict === 'caution'
      ? (isDark ? 'bg-amber-500/15 text-amber-300' : 'bg-amber-50 text-amber-700')
      : (isDark ? 'bg-emerald-500/10 text-emerald-300' : 'bg-emerald-50 text-emerald-700');
  return (
    <div className="mt-1.5 flex flex-wrap gap-1" aria-label={t('comets.bestNights')}>
      {shown.map(n => (
        <Tip
          key={n.start}
          text={t('comets.nightTitle', {
            time: n.bestTime ? formatHm(new Date(n.bestTime), observerTimezone) : '',
            moon: n.moonIllumination,
          })}
          describe={false}
          className="inline-flex"
        >
          <span className={`rounded-full px-1.5 py-0.5 text-[0.625rem] font-medium tabular-nums ${tone(n)}`}>
            {dayLabel(n.start, observerTimezone)} · {Math.round(n.maxAlt ?? 0)}°
          </span>
        </Tip>
      ))}
    </div>
  );
}
