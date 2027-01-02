import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePanelHalfOpen } from './usePanelHalfOpen';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Hourglass, ChevronRight, ChevronDown, Pencil, Plus, X, Loader2, AlertTriangle, Sparkles } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import {
  getIntegrationByFilter,
  goalExposureOf,
  getObjectSignalToNoise,
  saveIntegrationGoals,
  type FilterIntegration,
  type FilterSignalToNoise,
  type IntegrationGoal,
} from '../../lib/api/library';
import { Button } from '../ui/Button';
import { textLinkClass } from '../ui/buttonClass';
import { Tip } from '../ui/Tip';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate } from '../../lib/formatLocale';
import type { SuggestedFilter } from '../../lib/integrationSuggestion';
import { IntegrationSuggestionPanel, type SuggestionTarget } from './IntegrationSuggestionPanel';

/**
 * Object-level integration per filter, with an optional goal per filter
 * (`server/lib/library/integration.ts`). Answers "how much OIII do I have on
 * this object, and how much is left?" for multi-night campaigns.
 *
 * Same collapsed-when-empty convention as the processed / project-archive
 * sections: an object with no subs and no goals doesn't take up space open.
 */

/** One row in goal-edit mode. `hours` stays a string while typing so "1." or
 *  "" don't get coerced mid-edit. */
interface GoalDraft {
  key: string;
  filter: string | null;
  hours: string;
  /** Rows added by the user in edit mode have an editable name. */
  isNew: boolean;
}

function goalHoursString(goalSec: number | null): string {
  if (!goalSec) return '';
  const h = goalSec / 3600;
  return Number.isInteger(h) ? String(h) : h.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

function parseHours(value: string): number | null {
  const trimmed = value.trim().replace(',', '.');
  if (trimmed === '') return 0;
  const n = Number(trimmed);
  return Number.isFinite(n) && n >= 0 && n <= 1000 ? n : null;
}

export function ObjectIntegrationSection({
  objectId,
  isAdmin,
  suggestionTarget = null,
  bare = false,
  autoEdit = false,
  fallbackIntegrationSec = null,
  compact = false,
  totalSec = 0,
  footer,
  ownOnly = false,
  startFolded = false,
  onEditDone,
}: {
  objectId: string;
  isAdmin: boolean;
  /** Catalog facts and site Bortle for the suggested-goals panel; null hides it. */
  suggestionTarget?: SuggestionTarget | null;
  /** Drop the card's own border and surface, for a section that sits inside
   *  ObjectProjectPanel's shared card. */
  bare?: boolean;
  /** Open straight into goal editing once the data is in, for "Set goal" from a card. */
  autoEdit?: boolean;
  /** Integration known without sub-frames (the device sidecar or the stacked files' names): shown in the summary so
   *  an object with eight stacks and no synced subs does not read "None yet". */
  fallbackIntegrationSec?: number | null;
  /** A section of a narrow panel: no surface or icons, the total large under the heading, and the goals behind a link. */
  compact?: boolean;
  /** The total to show when `compact`, which the page counts itself. */
  totalSec?: number;
  /** Shown under the total when `compact`, open or folded (the project page's goal bar and where the time is). */
  footer?: ReactNode;
  /** Count this object only, without its mosaic or filter versions, as a project does. */
  ownOnly?: boolean;
  /** Open only once asked, for a page where the summary under the heading is enough. */
  startFolded?: boolean;
  /** Only the goal editor, for a dialog that has its own heading: called when the goals are saved or left. Use with
   *  `autoEdit`. */
  onEditDone?: () => void;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation('library');
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ownOnly ? ['integration-by-filter', objectId, 'own'] : ['integration-by-filter', objectId],
    queryFn: () => getIntegrationByFilter(objectId, !ownOnly),
    enabled: !!objectId,
  });

  const filters = data?.filters ?? [];
  const objectFilters = filters.flatMap(f => (f.filter !== null && f.frames > 0 ? [f.filter] : []));
  const hasContent = filters.length > 0;
  // Signal-to-noise reached per filter: read only once the integration is, and only where there are frames.
  const { data: snr } = useQuery({
    queryKey: ['object-snr', objectId],
    queryFn: () => getObjectSignalToNoise(objectId),
    enabled: !!objectId && hasContent,
    staleTime: 60_000,
    retry: false,
  });
  const snrOf = (filter: string | null) => snr?.filters.find(f => f.filter === filter);

  // Same null-means-follow-default / reset-on-object-change pattern as
  // ObjectProcessedSection.
  const [manualOpen, setOwnOpen] = useState<boolean | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<GoalDraft[] | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [prevObjectId, setPrevObjectId] = useState(objectId);
  if (objectId !== prevObjectId) {
    setPrevObjectId(objectId);
    setOwnOpen(null);
    setExpanded(null);
    setDrafts(null);
    setSuggesting(false);
    setError(null);
  }
  const { isOpen, setOpen: setManualOpen } = usePanelHalfOpen('integration', hasContent && !startFolded, [manualOpen, setOwnOpen]);
  const editing = drafts !== null;

  const filterLabel = (f: string | null) => f ?? t('objectDetail.integrationSection.noFilter');
  const rowKey = (f: string | null) => f ?? '\u0000none';

  const startEditing = () => {
    setError(null);
    // With nothing to edit yet, the suggestion is the starting point rather than an extra button.
    setSuggesting(!!suggestionTarget && filters.length === 0);
    setManualOpen(true);
    setDrafts(filters.map(f => ({
      key: rowKey(f.filter),
      filter: f.filter,
      hours: goalHoursString(f.goalSec),
      isNew: false,
    })));
  };

  // Render-phase, once: the editor needs the loaded filters, so it opens when they arrive rather than on mount.
  const rootRef = useRef<HTMLDivElement>(null);
  const [autoStarted, setAutoStarted] = useState(false);
  if (autoEdit && isAdmin && !isLoading && !autoStarted && !editing) {
    setAutoStarted(true);
    startEditing();
  }
  useEffect(() => {
    if (autoEdit && editing && !onEditDone) rootRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [autoEdit, editing, onEditDone]);

  const addDraft = () => {
    setDrafts(d => [...(d ?? []), { key: `new-${Date.now()}`, filter: '', hours: '', isNew: true }]);
  };

  /** A row that was already saved keeps its place with an empty goal, so Save removes the goal and Cancel still undoes it.
   *  A row added in this editor just goes away. */
  const clearDraft = (i: number) => {
    setDrafts(ds => (ds ?? []).flatMap((x, j) => (j !== i ? [x] : x.isNew ? [] : [{ ...x, hours: '' }])));
  };
  const clearAllDrafts = () => {
    setDrafts(ds => (ds ?? []).flatMap(x => (x.isNew ? [] : [{ ...x, hours: '' }])));
  };

  /** Fill the goal fields from a suggestion. Rows for a filter that already
   *  exists are updated in place; the rest are added. Nothing is saved. */
  const applySuggestion = (suggested: SuggestedFilter[]) => {
    setDrafts(ds => {
      const next = [...(ds ?? [])];
      for (const s of suggested) {
        const hours = String(s.hours);
        const at = next.findIndex(d => d.filter === s.filter);
        if (at >= 0) {
          next[at] = { ...next[at], hours };
        } else if (s.filter === null) {
          next.push({ key: rowKey(null), filter: null, hours, isNew: false });
        } else {
          next.push({ key: `suggest-${s.filter}`, filter: s.filter, hours, isNew: true });
        }
      }
      return next;
    });
    setSuggesting(false);
  };

  const save = async () => {
    if (!drafts || saving) return;
    const goals: IntegrationGoal[] = [];
    for (const d of drafts) {
      const hours = parseHours(d.hours);
      if (hours === null) {
        setError(t('objectDetail.integrationSection.invalidHours'));
        return;
      }
      const name = d.isNew ? (d.filter ?? '').trim() : d.filter;
      if (d.isNew && !name) {
        if (hours > 0) {
          setError(t('objectDetail.integrationSection.missingFilterName'));
          return;
        }
        continue; // empty new row: ignore
      }
      goals.push({ filter: name, goalSec: Math.round(hours * 3600) });
    }
    setSaving(true);
    setError(null);
    try {
      await saveIntegrationGoals(objectId, goals);
      await queryClient.invalidateQueries({ queryKey: ['integration-by-filter', objectId] });
      await queryClient.invalidateQueries({ queryKey: ['integration-progress'] });
      setDrafts(null);
      onEditDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('objectDetail.integrationSection.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const strong = isDark ? 'text-slate-200' : 'text-slate-800';
  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const inputCls = `px-2.5 py-1.5 rounded-lg border text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/30 ${
    isDark ? 'bg-slate-800 border-slate-700 text-slate-200 placeholder-slate-600' : 'bg-white border-slate-200 text-slate-800 placeholder-slate-400'
  }`;
  const buttonCls = `shrink-0 inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1.5 rounded-lg transition disabled:opacity-50 ${
    isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
  }`;

  const hasGoals = filters.some(f => f.goalSec);
  // In the narrow column a filter with under a minute and no goal is a stray frame, not something to read.
  const worthShowing = compact ? filters.filter(f => f.goalSec || f.exposureSec >= 60) : filters;
  const shown = worthShowing.length > 0 ? worthShowing : filters;
  const summary = data && data.totalFrames > 0
    ? t('objectDetail.integrationSection.summary', {
      total: formatDuration(data.totalExposureSec),
      count: shown.filter(f => f.frames > 0).length,
    })
    : fallbackIntegrationSec
      ? t('objectDetail.integrationSection.summaryFromStacks', { total: formatDuration(fallbackIntegrationSec) })
      : t('objectDetail.integrationSection.notMeasured');

  // Folded on a page that already shows the total: the time per filter, which is what the total does not say.
  const shot = shown.filter(f => f.frames > 0);
  const split = startFolded && !isOpen && shot.length > 1
    ? shot.map(f => `${filterLabel(f.filter)} ${formatDuration(f.exposureSec)}`).join(' · ')
    : null;
  // Under the large total: which filters it is made of.
  const compactSummary = totalSec <= 0 ? t('objectDetail.integrationSection.notMeasured') : split ?? (shot.length === 1 ? filterLabel(shot[0].filter) : '');

  return (
    <div ref={rootRef} className={bare || compact
      ? 'min-w-0'
      : `rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'}`}>
      {!onEditDone && <div className={isOpen ? `border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}` : ''}>
      <div className={`flex items-center gap-2 ${compact ? 'px-4 pt-4' : 'p-4 min-h-[68px]'}`}>
        <button
          type="button"
          onClick={() => setManualOpen(!isOpen)}
          aria-expanded={isOpen}
          className={`flex items-center gap-x-2 flex-1 min-w-0 text-left ${compact ? 'flex-row-reverse justify-end' : ''}`}
        >
          {isOpen
            ? <ChevronDown className={`w-4 h-4 shrink-0 ${muted}`} />
            : <ChevronRight className={`w-4 h-4 shrink-0 ${muted}`} />}
          {!compact && <Hourglass className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />}
          <span className={`text-sm font-semibold ${strong}`}>
            {t('objectDetail.integrationSection.heading')}
          </span>
          {!compact && <span className={`text-xs ${muted} truncate`}>{isLoading ? '…' : split ?? summary}</span>}
        </button>
        {isAdmin && !editing && (
          <button type="button" onClick={startEditing} className={compact ? `shrink-0 rounded-lg py-1 text-xs ${textLinkClass(isDark)}` : buttonCls}>
            {!compact && <Pencil className="w-3.5 h-3.5" />}
            {hasGoals ? t('objectDetail.integrationSection.editGoals') : t('objectDetail.integrationSection.setGoal')}
          </button>
        )}
      </div>
      {compact && (
        <div className="space-y-2 px-4 pb-4 pt-1">
          <div>
            {totalSec > 0 && <p className={`font-display text-2xl font-bold tabular-nums ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{formatDuration(totalSec)}</p>}
            {!isLoading && compactSummary && <p className={`text-xs tabular-nums ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{compactSummary}</p>}
          </div>
          {footer}
        </div>
      )}
      </div>}

      {isOpen && !editing && !onEditDone && (
        <>
          {!hasContent && !isLoading && (
            <p className={`p-4 text-sm ${subtle}`}>
              {t('objectDetail.integrationSection.emptyHint')}
            </p>
          )}
          {hasContent && (
            <div className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-100'}`}>
              {shown.map(f => (
                <FilterRow
                  key={rowKey(f.filter)}
                  row={f}
                  snr={snrOf(f.filter)}
                  label={filterLabel(f.filter)}
                  isDark={isDark}
                  compact={compact}
                  open={expanded === rowKey(f.filter)}
                  onToggle={() => setExpanded(e => (e === rowKey(f.filter) ? null : rowKey(f.filter)))}
                />
              ))}
            </div>
          )}
          {data && data.unreadableFrames > 0 && (
            <p className={`flex items-center gap-1.5 px-4 pb-3 pt-2 text-xs ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {t('objectDetail.integrationSection.unreadable', { count: data.unreadableFrames })}
            </p>
          )}
        </>
      )}

      {isOpen && editing && (
        <div className={`space-y-3 ${onEditDone ? '' : 'p-4'}`}>
          <p className={`text-xs ${muted}`}>{t('objectDetail.integrationSection.editHint')}</p>
          {suggestionTarget && !suggesting && (
            <button type="button" onClick={() => setSuggesting(true)} className={buttonCls}>
              <Sparkles className="w-3.5 h-3.5" />
              {t('objectDetail.integrationSection.suggest.button')}
            </button>
          )}
          {suggestionTarget && suggesting && (
            <IntegrationSuggestionPanel
              target={suggestionTarget}
              objectFilters={objectFilters}
              onApply={applySuggestion}
              onClose={() => setSuggesting(false)}
            />
          )}
          {drafts.length === 0 && !suggesting && (
            <p className={`text-sm ${subtle}`}>{t('objectDetail.integrationSection.noFiltersYet')}</p>
          )}
          {drafts.map((d, i) => (
            <div key={d.key} className={`flex items-center gap-2 ${!d.isNew && !(parseHours(d.hours) ?? 1) ? 'opacity-60' : ''}`}>
              {d.isNew ? (
                <input
                  type="text"
                  value={d.filter ?? ''}
                  maxLength={64}
                  placeholder={t('objectDetail.integrationSection.filterPlaceholder')}
                  aria-label={t('objectDetail.integrationSection.filterPlaceholder')}
                  onChange={e => setDrafts(ds => ds!.map((x, j) => (j === i ? { ...x, filter: e.target.value } : x)))}
                  className={`flex-1 min-w-0 ${inputCls}`}
                />
              ) : (
                <span className={`flex-1 min-w-0 truncate text-sm font-medium ${strong}`}>{filterLabel(d.filter)}</span>
              )}
              <input
                type="text"
                inputMode="decimal"
                value={d.hours}
                placeholder="0"
                aria-label={t('objectDetail.integrationSection.goalHoursFor', { filter: filterLabel(d.filter) || '…' })}
                onChange={e => setDrafts(ds => ds!.map((x, j) => (j === i ? { ...x, hours: e.target.value } : x)))}
                className={`w-20 text-right ${inputCls}`}
              />
              <span className={`text-xs w-3 ${muted}`}>{t('objectDetail.integrationSection.hoursUnit')}</span>
              <Tip text={d.isNew ? undefined : t('objectDetail.integrationSection.clearGoal')} describe={false} className="inline-flex">
                <button
                  type="button"
                  onClick={() => clearDraft(i)}
                  disabled={!d.isNew && !d.hours.trim()}
                  className={`p-1.5 rounded-lg disabled:opacity-30 disabled:cursor-default ${isDark ? 'text-slate-500 hover:bg-slate-800' : 'text-slate-400 hover:bg-slate-100'}`}
                  aria-label={d.isNew
                    ? t('objectDetail.integrationSection.removeRow')
                    : t('objectDetail.integrationSection.clearGoalFor', { filter: filterLabel(d.filter) })}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </Tip>
            </div>
          ))}
          {error && <p className={`text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>{error}</p>}
          {/* The card can be a 272px column, a phone or the full page, so the row wraps instead of trusting `compact`. */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={addDraft}>
                <Plus className="w-3.5 h-3.5" />
                {t('objectDetail.integrationSection.addFilter')}
              </Button>
              {drafts.filter(d => (parseHours(d.hours) ?? 0) > 0).length > 1 && (
                <Button variant="secondary" size="sm" onClick={clearAllDrafts}>
                  {t('objectDetail.integrationSection.clearAll')}
                </Button>
              )}
            </div>
            <div className="ml-auto flex items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => { setDrafts(null); setError(null); onEditDone?.(); }} disabled={saving}>
                {t('objectDetail.integrationSection.cancel')}
              </Button>
              <Button size="sm" onClick={() => void save()} disabled={saving}>
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {t('objectDetail.integrationSection.save')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function FilterRow({
  row,
  snr,
  label,
  isDark,
  compact,
  open,
  onToggle,
}: {
  row: FilterIntegration;
  snr?: FilterSignalToNoise;
  label: string;
  isDark: boolean;
  compact: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation('library');
  // A goal is the depth every panel of a mosaic needs, so a mosaic counts what each panel has.
  const toward = goalExposureOf(row);
  const pct = row.goalSec ? Math.min(100, Math.round((toward / row.goalSec) * 100)) : null;
  const done = pct !== null && pct >= 100;
  const remaining = row.goalSec ? Math.max(0, row.goalSec - toward) : 0;
  const panels = row.panels && row.panels > 1 ? row.panels : 0;
  const hasNights = row.nights.length > 0;

  return (
    <div className={compact ? 'px-3.5 py-2.5' : 'px-4 py-3'}>
      <button
        type="button"
        onClick={hasNights ? onToggle : undefined}
        aria-expanded={hasNights ? open : undefined}
        className={`w-full text-left ${hasNights ? '' : 'cursor-default'}`}
      >
        <div className="flex items-baseline gap-2">
          <span className={`text-sm font-medium truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{label}</span>
          <span className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('objectDetail.integrationSection.frames', { count: row.frames })}
          </span>
          <span className="flex-1" />
          <span className={`text-sm tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
            {formatDuration(panels && row.goalSec ? toward : row.exposureSec)}
            {row.goalSec ? (
              <span className={isDark ? 'text-slate-500' : 'text-slate-400'}> / {formatDuration(row.goalSec)}</span>
            ) : null}
          </span>
        </div>
        {panels > 0 && (
          <p className={`mt-0.5 text-[0.6875rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t(row.goalSec ? 'objectDetail.integrationSection.perPanelGoal' : 'objectDetail.integrationSection.perPanel', {
              count: panels, each: formatDuration(toward), total: formatDuration(row.exposureSec),
            })}
          </p>
        )}
        {pct !== null && (
          <>
            <div
              className={`mt-2 h-1.5 rounded-full overflow-hidden ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-label={label}
            >
              <div
                className={`h-full rounded-full ${done ? 'bg-emerald-500' : 'bg-accent-500'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className={`mt-1 text-[0.6875rem] ${done ? (isDark ? 'text-emerald-400' : 'text-emerald-600') : (isDark ? 'text-slate-500' : 'text-slate-400')}`}>
              {done
                ? t('objectDetail.integrationSection.goalReached')
                : t('objectDetail.integrationSection.remaining', { duration: formatDuration(remaining), pct })}
            </p>
          </>
        )}
      </button>
      {snr && snr.measuredFrames > 0 && (!compact || row.goalSec) && <SnrLine snr={snr} isDark={isDark} />}
      {open && hasNights && (
        <ul className={`mt-2 space-y-0.5 text-xs ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
          {row.nights.map(n => (
            <li key={n.date} className="flex gap-2 tabular-nums">
              <span className="flex-1">
                {n.date === 'unknown'
                  ? t('objectDetail.integrationSection.unknownNight')
                  : formatDate(new Date(`${n.date}T12:00:00`), { year: 'numeric', month: 'short', day: 'numeric' })}
              </span>
              <span>{t('objectDetail.integrationSection.frames', { count: n.frames })}</span>
              <span className="w-16 text-right">{formatDuration(n.exposureSec)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Past this, hours left say more about the estimate than about the night: the filter is very faint here, or the object
 *  fills the frame and barely stands out of what surrounds it. */
const FAR_HOURS = 100;

/** Hours as the row shows them, to the nearest 10 minutes and never under 10. */
function hoursText(hours: number): string {
  return formatDuration(Math.max(600, Math.round(hours * 3600 / 600) * 600));
}

/**
 * How far this filter's stack is from a clean result: the signal-to-noise reached against the goal, and the hours of
 * exposure still needed at the rate this filter's frames bring. The tooltip says how it is worked out.
 */
export function SnrLine({ snr, isDark }: { snr: FilterSignalToNoise; isDark: boolean }) {
  const { t } = useTranslation('library');
  const reached = snr.hoursLeft === 0;
  const tip = [
    t('objectDetail.integrationSection.snr.how', { measured: snr.measuredFrames, frames: snr.frames }),
    snr.perHour !== null ? t('objectDetail.integrationSection.snr.rate', { perHour: Math.round(Math.sqrt(snr.perHour)) }) : null,
    t('objectDetail.integrationSection.snr.goalWhere', { goal: snr.goal }),
    snr.hoursLeft !== null && snr.hoursLeft > FAR_HOURS ? t('objectDetail.integrationSection.snr.farWhy') : null,
  ].filter(Boolean).join(' ');
  return (
    <Tip text={tip} focusable className={`mt-1 block text-[0.6875rem] ${reached ? (isDark ? 'text-emerald-400' : 'text-emerald-600') : (isDark ? 'text-slate-400' : 'text-slate-500')}`}>
      {reached
        ? t('objectDetail.integrationSection.snr.reached', { snr: Math.round(snr.snr), goal: snr.goal })
        : snr.hoursLeft !== null && snr.hoursLeft > FAR_HOURS
          ? t('objectDetail.integrationSection.snr.far', { snr: Math.round(snr.snr), goal: snr.goal, hours: FAR_HOURS })
          : snr.hoursLeft !== null
          ? t('objectDetail.integrationSection.snr.left', { snr: Math.round(snr.snr), goal: snr.goal, duration: hoursText(snr.hoursLeft) })
          : t('objectDetail.integrationSection.snr.only', { snr: Math.round(snr.snr), goal: snr.goal })}
    </Tip>
  );
}
