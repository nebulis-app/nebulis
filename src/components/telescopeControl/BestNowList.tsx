import { Fragment, useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Play, Telescope, Undo2 } from 'lucide-react';
import { selectBestNow, selectWantedNow, type BestNowKind } from '../../lib/bestNow';
import { BestTag } from '../best/BestTag';
import { useIntegrationProgress } from '../../hooks/useIntegrationProgress';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { formatHm } from '../../lib/timeFormat';
import { NATIVE_IMAGING_KEY } from './ops/helpers';
import { imageTargetNow } from './imageTargetNow';
import type { GoToTarget } from './MountPanel';
import { OpenArmButton } from './OpenArmButton';
import { Tip } from '../ui/Tip';
import { useBestNow } from './useBestNow';
import { ControlObjectModal, type ImageNowMosaic } from './ControlObjectModal';
import type { PlannerTarget } from '../../lib/api/planner';
import { choiceSelected } from '../filters/selection';
import { buttonClass } from '../ui/buttonClass';
import { setUiSetting } from '../../lib/uiSettings';

interface Props {
  isDark: boolean;
  id: string;
  /** The viewer can command the telescope and it is connected and not parked. */
  usable: boolean;
  /** The mount is folded down. It is the usual reason the Image buttons are dimmed, so it gets its own message. */
  parked?: boolean;
  /** Opens the arm from the parked note. */
  onOpenArm?: () => void;
  openArmDisabled?: boolean;
  /** Long side of this telescope's field in degrees. Objects far smaller or larger than it rank lower. Absent means a Seestar S50's. */
  fovLongDeg?: number;
  /** Puts the object in the Aim step, so it is the one the page names and images. */
  onPick: (target: GoToTarget) => void;
  /** The pick is made: the card goes back to its One target view. */
  onDone: () => void;
  /** Imaging, centering or the telescope's own plan is using it. */
  busy: boolean;
  /** Asked before a run replaces one that is already going. */
  onBeforeStart?: (next?: { id: string; name: string }) => Promise<boolean>;
}

/** How long Undo is offered before the telescope moves. */
const UNDO_SECONDS = 3;

const sameName = (name: string, id: string): boolean => name.replace(/\s+/g, '').toLowerCase() === id.replace(/\s+/g, '').toLowerCase();

const FILTERS_KEY = 'nebulis_control_best_filters';
const KIND_CHOICES: readonly BestNowKind[] = ['galaxy', 'nebula', 'cluster'];

function readStored(): { kinds: BestNowKind[]; hideImaged: boolean } {
  try {
    const raw = JSON.parse(localStorage.getItem(FILTERS_KEY) ?? '{}') as { kinds?: unknown; hideImaged?: unknown };
    const kinds = Array.isArray(raw.kinds) ? KIND_CHOICES.filter(k => (raw.kinds as unknown[]).includes(k)) : [];
    return { kinds, hideImaged: raw.hideImaged === true };
  } catch {
    return { kinds: [], hideImaged: false };
  }
}

function writeStored(value: { kinds: BestNowKind[]; hideImaged: boolean }): void {
  try { setUiSetting(FILTERS_KEY, JSON.stringify(value)); } catch { /* the choice just is not remembered */ }
}

/**
 * What is worth pointing at right now: the Planner's "Best tonight" order narrowed to what is high enough this minute, each with its picture,
 * how high it is and when it peaks and sets, and one Image button (the telescope goes to the object, centers, focuses and stacks). The
 * telescope moves three seconds after the press, so a slip can be undone; leaving the list or losing the telescope undoes it too.
 * The object also lands in the Aim step. A few toggles narrow it by kind and hide what is imaged; wishlist objects and ones with
 * goal time left are listed before the rest.
 */
export function BestNowList({ isDark, id, usable, parked = false, onOpenArm, openArmDisabled = false, fovLongDeg, onPick, onDone, busy, onBeforeStart }: Props) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [workingOn, setWorkingOn] = useState<string | null>(null);
  const [counting, setCounting] = useState<{ target: PlannerTarget; left: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const [inspected, setInspected] = useState<PlannerTarget | null>(null);
  const m = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.best.${key}`, values);

  // The site's own minimum altitude decides what is high enough, and what "sets" means in the list.
  const { planner, minAlt, readAt, darkStart, darkEnd, notDark } = useBestNow();
  const progressFor = useIntegrationProgress();
  const [kinds, setKinds] = useState<BestNowKind[]>(() => readStored().kinds);
  const [hideImaged, setHideImaged] = useState<boolean>(() => readStored().hideImaged);
  const toggleKind = (kind: BestNowKind) => {
    const next = kinds.includes(kind) ? kinds.filter(k => k !== kind) : [...kinds, kind];
    setKinds(next);
    writeStored({ kinds: next, hideImaged });
  };
  const toggleHideImaged = () => { setHideImaged(!hideImaged); writeStored({ kinds, hideImaged: !hideImaged }); };
  const { wantedRows, otherRows } = useMemo(() => {
    const targets = planner.data?.targets ?? [];
    const options = {
      minAlt,
      darkStart,
      darkEnd,
      fovLongArcmin: fovLongDeg ? fovLongDeg * 60 : undefined,
      kinds,
      hideImaged,
      hasGoalTimeLeft: (t: PlannerTarget) => {
        const progress = progressFor(t.libraryObjectId ?? t.id);
        return !!progress && !progress.complete && progress.filters.some(f => f.remainingSec > 0);
      },
    };
    const wanted = selectWantedNow(targets, readAt, options);
    const shown = new Set(wanted.map(r => r.target.id));
    return { wantedRows: wanted, otherRows: selectBestNow(targets, readAt, options).filter(r => !shown.has(r.target.id)) };
  }, [planner.data, darkStart, darkEnd, readAt, minAlt, fovLongDeg, kinds, hideImaged, progressFor]);
  const rows = useMemo(() => [...wantedRows, ...otherRows], [wantedRows, otherRows]);
  const timeZone = planner.data?.observerTimezone ?? undefined;

  const nameOf = (target: PlannerTarget) => target.commonNames[0] ?? target.name;
  const mayStart = async (target: PlannerTarget) => !onBeforeStart || onBeforeStart({ id: target.id, name: nameOf(target) });

  const go = useMutation({
    // `asked` says the page's questions were already answered, before the countdown.
    mutationFn: async ({ target, mosaic, asked = false }: { target: PlannerTarget; mosaic?: ImageNowMosaic; asked?: boolean }): Promise<GoToTarget | null> => {
      if (!asked && !(await mayStart(target))) return null;
      queryClient.setQueryData(NATIVE_IMAGING_KEY(id), await imageTargetNow(id, target, mosaic));
      return { ra: target.ra, dec: target.dec, name: target.id, objectType: target.type };
    },
    onMutate: ({ target }) => { setError(null); setWorkingOn(target.id); },
    onSuccess: goTo => { if (goTo) { onPick(goTo); onDone(); } },
    onError: err => setError(err instanceof Error ? err.message : String(err)),
    onSettled: () => setWorkingOn(null),
  });

  // The questions first, then the countdown: nothing is asked once the telescope is about to move.
  const image = async (target: PlannerTarget) => {
    setError(null);
    setAsking(true);
    try {
      if (await mayStart(target)) setCounting({ target, left: UNDO_SECONDS });
    } finally {
      setAsking(false);
    }
  };
  // The telescope must still be free, and the row with its Undo still on screen, when the time is up.
  const canCount = !!counting && usable && !busy && rows.some(r => r.target.id === counting.target.id);
  if (counting && !canCount) setCounting(null);
  const start = go.mutate;
  useEffect(() => {
    if (!counting) return;
    const timer = setTimeout(() => {
      if (counting.left > 1) { setCounting({ ...counting, left: counting.left - 1 }); return; }
      setCounting(null);
      start({ target: counting.target, asked: true });
    }, 1000);
    return () => clearTimeout(timer);
  }, [counting, start]);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const line = isDark ? 'border-slate-800' : 'border-slate-200';
  const blockedReason = usable ? (busy ? m('busy') : null) : parked ? m('parked') : m('notReady');
  const time = (iso: string | null): string => (iso ? formatHm(new Date(iso), timeZone) : '-');

  const chip = (on: boolean) => `rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${on
    ? `border-transparent ${choiceSelected(isDark)}`
    : isDark ? 'border-transparent bg-slate-800 text-slate-300 hover:text-slate-100' : 'border-slate-300 text-slate-500 hover:text-slate-800'}`;

  if (planner.isPending) {
    return <p className={`flex items-center gap-2 p-4 text-sm ${muted}`}><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{m('loading')}</p>;
  }
  if (planner.isError || planner.data?.locationSet === false) {
    return <p className={`p-4 text-sm ${muted}`}>{m(planner.data?.locationSet === false ? 'noLocation' : 'failed')}</p>;
  }

  return (
    <div className={`border-t ${line}`}>
      {/* A run in progress is explained on the buttons themselves; the notice is for a telescope that cannot be used at all. */}
      {!usable && blockedReason && (
        <p role="status" className="mx-4 mt-3 flex items-center gap-2 rounded-lg bg-accent-500/15 px-3 py-2 text-sm font-medium text-accent-500">
          <Telescope className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1">{blockedReason}</span>
          {parked && onOpenArm && <OpenArmButton isDark={isDark} onOpen={onOpenArm} disabled={openArmDisabled} />}
        </p>
      )}
      <div role="group" aria-label={m('filters')} className="flex flex-wrap items-center gap-1.5 px-4 pt-3">
        {KIND_CHOICES.map(kind => (
          <button key={kind} type="button" aria-pressed={kinds.includes(kind)} onClick={() => toggleKind(kind)} className={chip(kinds.includes(kind))}>
            {m(`kind.${kind}`)}
          </button>
        ))}
        <button type="button" aria-pressed={hideImaged} onClick={toggleHideImaged} className={chip(hideImaged)}>{m('hideImaged')}</button>
      </div>
      {rows.length === 0 ? (
        <p className={`p-4 text-sm ${muted}`}>{notDark ? t(notDark.key, notDark.values) : m(kinds.length > 0 || hideImaged ? 'noneFiltered' : 'none')}</p>
      ) : (
        <ul className="p-2">
          {rows.map((row, index) => {
            const { target } = row;
            const heading = wantedRows.length === 0 ? null : index === 0 ? m('wanted') : index === wantedRows.length ? m('allTargets') : null;
            const working = workingOn === target.id;
            const undoable = counting?.target.id === target.id;
            const altPct = Math.max(0, Math.min(100, (target.altNow / 90) * 100));
            const peakPct = Math.max(0, Math.min(100, (target.maxAlt / 90) * 100));
            return (
              <Fragment key={target.id}>
              {heading && <li className={`px-2 pt-2 text-xs font-medium ${muted}`}>{heading}</li>}
              <li className={`flex items-center gap-3 rounded-xl p-2 ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}`}>
                <img
                  src={getCatalogThumbnailUrl(target.id, target.majorAxisArcmin, 120, 120)}
                  alt=""
                  loading="lazy"
                  className={`h-14 w-14 shrink-0 rounded-lg object-cover ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline gap-2 font-display text-sm font-semibold">
                    <button type="button" onClick={() => setInspected(target)} className="min-w-0 truncate text-left hover:text-accent-500 hover:underline focus-visible:outline-2 focus-visible:outline-accent-500">
                      {nameOf(target)}
                    </button>
                    {/* Many objects are named by their id ("M106"); say it once. */}
                    {sameName(nameOf(target), target.id) ? null : <span className={`shrink-0 font-display text-xs font-normal ${muted}`}>{target.id}</span>}
                  </p>
                  <p className={`truncate text-xs ${muted}`}>
                    {[target.type, target.magnitude !== null ? `mag ${target.magnitude.toFixed(1)}` : null, target.isAlreadyImaged ? m('imaged').toLowerCase() : null].filter(Boolean).join(' · ')}
                  </p>
                  <div className="empty:hidden"><BestTag best={target.best} /></div>
                  {/* Altitude now against the 90 degree sky, with a tick where tonight's highest point is. */}
                  <div className="mt-1.5 flex items-center gap-2">
                    <div
                      role="img"
                      aria-label={m('altitudeLabel', { now: Math.round(target.altNow), peak: Math.round(target.maxAlt) })}
                      className={`relative h-1.5 flex-1 rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
                    >
                      <div className={`absolute inset-y-0 left-0 rounded-full ${isDark ? 'bg-slate-400' : 'bg-slate-500'}`} style={{ width: `${altPct}%` }} />
                      <div className={`absolute -top-0.5 h-2.5 w-0.5 ${isDark ? 'bg-slate-300' : 'bg-slate-600'}`} style={{ left: `${peakPct}%` }} />
                    </div>
                    <span className="w-9 shrink-0 text-right font-display text-[0.8125rem] font-medium tabular-nums">{Math.round(target.altNow)}°</span>
                  </div>
                  {undoable ? (
                    <p className="mt-0.5 truncate text-xs font-medium text-accent-500">
                      <span aria-hidden="true">{m('slewingIn', { count: counting.left })}</span>
                      <span role="status" className="sr-only">{m('slewingTo', { name: nameOf(target), count: UNDO_SECONDS })}</span>
                    </p>
                  ) : (
                    <p className={`mt-0.5 truncate text-xs ${muted}`}>
                      {m(`phase.${row.phase}`, { peak: Math.round(target.maxAlt), peakTime: time(target.maxAltTime), setTime: time(target.setsAt) })}
                    </p>
                  )}
                </div>
                <Tip text={blockedReason} describe={false} className="inline-flex shrink-0">
                  <button
                    type="button"
                    disabled={!usable || busy || go.isPending || asking || (!!counting && !undoable)}
                    className={buttonClass('secondary', 'sm', isDark, `ring-1 ring-inset ${isDark ? 'ring-slate-700' : 'ring-slate-200'}`)}
                    // The second click of a double click lands on Undo, and is not one.
                    onClick={e => { if (!undoable) void image(target); else if (e.detail < 2) setCounting(null); }}
                    aria-label={m(undoable ? 'undoTarget' : 'imageTarget', { name: nameOf(target) })}
                  >
                    {working ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : undoable ? <Undo2 className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                    <span>{undoable ? m('undo') : m('image')}</span>
                  </button>
                </Tip>
              </li>
              </Fragment>
            );
          })}
        </ul>
      )}
      {inspected && (
        <ControlObjectModal
          darkEnd={darkEnd}
          isDark={isDark}
          target={inspected}
          site={planner.data?.observerLat != null && planner.data.observerLon != null
            ? { lat: planner.data.observerLat, lon: planner.data.observerLon, timeZone, moonIllumination: planner.data.moonIllumination, minAlt }
            : null}
          imaging={{
            busy: go.isPending,
            blockedReason: !usable || busy ? blockedReason : null,
            error,
            start: mosaic => go.mutate(
              { target: inspected, mosaic },
              { onSuccess: result => { if (result) setInspected(null); } },
            ),
          }}
          onClose={() => setInspected(null)}
        />
      )}
      {error && <p role="alert" className="px-4 pb-3 text-sm text-red-500">{error}</p>}
    </div>
  );
}
