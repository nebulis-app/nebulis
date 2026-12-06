import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Crosshair, Loader2, Play, Telescope } from 'lucide-react';
import { getPlannerTargets } from '../../lib/api/planner';
import { getActiveSite } from '../../lib/api/sites';
import { slewSeestar, startNativeImaging } from '../../lib/api/seestarControl';
import { BEST_NOW_MIN_ALT, selectBestNow, type BestNowKind } from '../../lib/bestNow';
import { useIntegrationProgress } from '../../hooks/useIntegrationProgress';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { bandForObjectType } from '../../lib/filterBands';
import { formatHm } from '../../lib/timeFormat';
import { NATIVE_IMAGING_KEY } from './ops/helpers';
import { storedNativeSettings } from './nativeImagingOptions';
import type { GoToTarget, RunCommand } from './MountPanel';
import { buttonClasses } from './styles';
import { OpenArmButton } from './OpenArmButton';
import { Tip } from '../ui/Tip';
import { ControlObjectModal, type ImageNowMosaic } from './ControlObjectModal';
import type { PlannerTarget } from '../../lib/api/planner';
import { FILTER_ON } from '../filters/selection';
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
  /** Runs a command on the telescope and refreshes the status (the page's `run`). */
  run: RunCommand;
  /** Puts the object in the Aim step, so it is the one the page names and images. */
  onPick: (target: GoToTarget) => void;
  /** The pick is made: the card goes back to its One target view. */
  onDone: () => void;
  /** Imaging, centering or the telescope's own plan is using it. */
  busy: boolean;
  /** Asked before a run replaces one that is already going. */
  onBeforeStart?: (nextName?: string) => Promise<boolean>;
}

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
 * how high it is and when it peaks and sets, and one Image button (the telescope goes to the object, centers, focuses and stacks).
 * The object also lands in the Aim step. A few toggles narrow it by kind and hide what is imaged; wishlist objects and ones with
 * goal time left are listed before the rest.
 */
export function BestNowList({ isDark, id, usable, parked = false, onOpenArm, openArmDisabled = false, fovLongDeg, run, onPick, onDone, busy, onBeforeStart }: Props) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  // The telescope does the imaging now; a Best pick starts its own run straight away.
  const imaging = true;
  const [error, setError] = useState<string | null>(null);
  const [workingOn, setWorkingOn] = useState<string | null>(null);
  const [inspected, setInspected] = useState<PlannerTarget | null>(null);
  const m = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.best.${key}`, values);

  // Altitudes are as of the reading, so it is read again every minute: what is high now changes while the page stays open.
  // The site's own minimum altitude decides what is high enough, and what "sets" means in the list.
  const site = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 5 * 60_000 });
  const minAlt = site.data?.minAlt ?? BEST_NOW_MIN_ALT;
  const planner = useQuery({
    queryKey: ['control-best-now', minAlt],
    queryFn: () => getPlannerTargets({ minAlt, limit: 60 }),
    refetchInterval: 60_000,
    staleTime: 30_000,
  });
  const readAt = planner.dataUpdatedAt;
  const progressFor = useIntegrationProgress();
  const [kinds, setKinds] = useState<BestNowKind[]>(() => readStored().kinds);
  const [hideImaged, setHideImaged] = useState<boolean>(() => readStored().hideImaged);
  const toggleKind = (kind: BestNowKind) => {
    const next = kinds.includes(kind) ? kinds.filter(k => k !== kind) : [...kinds, kind];
    setKinds(next);
    writeStored({ kinds: next, hideImaged });
  };
  const toggleHideImaged = () => { setHideImaged(!hideImaged); writeStored({ kinds, hideImaged: !hideImaged }); };
  const rows = useMemo(
    () => selectBestNow(planner.data?.targets ?? [], readAt, {
      minAlt,
      darkEnd: planner.data?.nightEnd ?? null,
      fovLongArcmin: fovLongDeg ? fovLongDeg * 60 : undefined,
      kinds,
      hideImaged,
      hasGoalTimeLeft: t => {
        const progress = progressFor(t.libraryObjectId ?? t.id);
        return !!progress && !progress.complete && progress.filters.some(f => f.remainingSec > 0);
      },
    }),
    [planner.data, readAt, minAlt, fovLongDeg, kinds, hideImaged, progressFor],
  );
  const timeZone = planner.data?.observerTimezone ?? undefined;

  const go = useMutation({
    mutationFn: async ({ target, mosaic }: { target: PlannerTarget; mosaic?: ImageNowMosaic }): Promise<GoToTarget | null> => {
      if (onBeforeStart && !(await onBeforeStart(target.commonNames[0] ?? target.name))) return null;
      const goTo: GoToTarget = { ra: target.ra, dec: target.dec, name: target.id };
      if (imaging) {
        const { exposure, options } = storedNativeSettings();
        // The LP filter follows the object's kind, exactly as the mission card does; the stored choice is only the fallback.
        const recommended = bandForObjectType(target.type);
        const next = await startNativeImaging(id, {
          target: { name: target.id, ra: target.ra, dec: target.dec },
          exposureS: exposure,
          mosaic: mosaic ? { scale: mosaic.scale, angle: mosaic.angle, starMapAngle: mosaic.starMapAngle } : undefined,
          autofocus: options.autofocus,
          focusGuard: options.focusGuard,
          lightPollutionFilter: recommended === null ? options.lightPollution : recommended === 'narrowband',
        });
        queryClient.setQueryData(NATIVE_IMAGING_KEY(id), next);
      } else {
        run(() => slewSeestar(id, target.ra, target.dec, target.id), 'slew');
      }
      return goTo;
    },
    onMutate: ({ target }) => { setError(null); setWorkingOn(target.id); },
    onSuccess: goTo => { if (goTo) { onPick(goTo); onDone(); } },
    onError: err => setError(err instanceof Error ? err.message : String(err)),
    onSettled: () => setWorkingOn(null),
  });

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const line = isDark ? 'border-slate-800' : 'border-slate-200';
  const blockedReason = usable ? (busy ? m('busy') : null) : parked ? m('parked') : m('notReady');
  const time = (iso: string | null): string => (iso ? formatHm(new Date(iso), timeZone) : '-');

  const chip = (on: boolean) => `rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors ${on
    ? `border-transparent ${FILTER_ON}`
    : isDark ? 'border-slate-700 text-slate-400 hover:text-slate-200' : 'border-slate-300 text-slate-500 hover:text-slate-800'}`;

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
        <p className={`p-4 text-sm ${muted}`}>{m(kinds.length > 0 || hideImaged ? 'noneFiltered' : 'none')}</p>
      ) : (
        <ul className="p-2">
          {rows.map(row => {
            const { target } = row;
            const working = workingOn === target.id;
            const altPct = Math.max(0, Math.min(100, (target.altNow / 90) * 100));
            const peakPct = Math.max(0, Math.min(100, (target.maxAlt / 90) * 100));
            return (
              <li key={target.id} className={`flex items-center gap-3 rounded-xl p-2 ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}`}>
                <img
                  src={getCatalogThumbnailUrl(target.id, target.majorAxisArcmin, 120, 120)}
                  alt=""
                  loading="lazy"
                  className={`h-14 w-14 shrink-0 rounded-lg object-cover ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
                />
                <div className="min-w-0 flex-1">
                  <p className="flex items-baseline gap-2 text-sm font-semibold">
                    <button type="button" onClick={() => setInspected(target)} title={m('details')} className="min-w-0 truncate text-left hover:text-accent-500 hover:underline focus-visible:outline-2 focus-visible:outline-accent-500">
                      {target.commonNames[0] ?? target.name}
                    </button>
                    {target.isAlreadyImaged && <span className={`shrink-0 rounded-full px-1.5 py-px text-xs font-medium ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>{m('imaged')}</span>}
                    <span className={`shrink-0 text-xs font-normal ${muted}`}>{target.id}</span>
                  </p>
                  <p className={`truncate text-xs ${muted}`}>
                    {[target.type, target.magnitude !== null ? `mag ${target.magnitude.toFixed(1)}` : null].filter(Boolean).join(' · ')}
                  </p>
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
                    <span className="w-9 shrink-0 text-right font-mono text-xs">{Math.round(target.altNow)}°</span>
                  </div>
                  <p className={`mt-0.5 text-xs ${muted}`}>
                    {m(`phase.${row.phase}`, { peak: Math.round(target.maxAlt), peakTime: time(target.maxAltTime), setTime: time(target.setsAt) })}
                  </p>
                </div>
                <Tip text={blockedReason} className="shrink-0">
                  <button
                    type="button"
                    disabled={!usable || busy || go.isPending}
                    className={`${buttonClasses(isDark, 'quiet')} h-10 shrink-0 !gap-1.5 !px-3`}
                    onClick={() => go.mutate({ target })}
                    aria-label={imaging ? m('imageTarget', { name: target.commonNames[0] ?? target.name }) : m('goTo')}
                    title={blockedReason ? undefined : imaging ? m('imageHint') : m('goHint')}
                  >
                    {working ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : imaging ? <Play className="h-4 w-4" aria-hidden="true" /> : <Crosshair className="h-4 w-4" aria-hidden="true" />}
                    {/* The word, so the button says whether it only goes there or also starts imaging; the tooltip says the rest. */}
                    <span className="text-xs font-medium">{imaging ? m('image') : m('goTo')}</span>
                  </button>
                </Tip>
              </li>
            );
          })}
        </ul>
      )}
      {inspected && (
        <ControlObjectModal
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
