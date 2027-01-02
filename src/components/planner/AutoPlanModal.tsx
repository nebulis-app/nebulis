/**
 * "Plan My Night" modal.
 *
 * A two-step, playful flow:
 *   1. Setup  — how long are you out, how to split the time, what to focus on.
 *   2. Preview — the generated plan with thumbnails, peak altitude, moon
 *      status and, when the forecast is used, cloud cover per block. Shuffle for a different take, then drop it onto the timeline.
 *
 * The actual scoring runs server-side (POST /planner/plan, see
 * server/lib/autoPlan.ts) so this matches what every other client produces
 * for the same inputs. This component only collects the knobs, renders the
 * result, and hands finished blocks back to the planner.
 */
import { useBestSettings } from '../../hooks/useBestSettings';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, Moon, ArrowUp, X, Shuffle, Clock, Hash, Telescope, Cloud, CloudOff, Wind, Hourglass, Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatHm } from '../../lib/timeFormat';
import { formatObjectName } from '../../lib/utils';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { generateNightPlanWithWeather } from '../../lib/api/planner';
import { ConfirmModal } from '../ConfirmModal';
import type { AutoPlanFocus, PlanBlock, PlanCandidate, PlanGoalsSummary, PlanWeatherSummary } from '../../lib/planTypes';
import { useIntegrationProgress } from '../../hooks/useIntegrationProgress';
import { formatDuration } from '../../lib/captureMetrics';
import { mergeSkipped } from '../../lib/planWeather';
import type { PlannerTarget } from '../../lib/api/planner';
import type { VisibleSkyMap } from '../../lib/visibilityCheck';
import { BodyScrollLock } from '../ui/BodyScrollLock';
import { choiceSelected, segment, segmentGroup } from '../filters/selection';
import { buttonClass } from '../ui/buttonClass';
import { Select } from '../ui/Select';
import { Checkbox } from '../ui/Checkbox';
import { FitBadge } from '../FitBadge';
import { usePlannerTelescope } from '../../hooks/usePlannerTelescope';
import { classifyFit, fitDisplayStrings, objectExtentArcmin, type FitAssessment } from '../../lib/telescopeFov';
import { NARROWBAND_KEY, shootsNarrowband } from '../../lib/shootsNarrowband';
import { setUiSetting } from '../../lib/uiSettings';
import { useQueries } from '@tanstack/react-query';
import { getObjectSignalToNoise } from '../../lib/api/library';
import { usePlannerPreferences } from '../../hooks/usePlannerPreferences';
import { plannerPreferencesForRequest, readPlanMyNightChoices, savePlanMyNightChoices } from '../../lib/plannerPreferences';
import { CatalogPicture } from '../ui/CatalogPicture';

const PLAN_FOCUSES: readonly AutoPlanFocus[] = ['all', 'galaxies', 'nebulas', 'clusters'];

interface AutoPlanModalProps {
  targets: PlannerTarget[];
  observerLat: number;
  observerLon: number;
  /** Earliest a block may start (rounded "now" tonight, else dusk). */
  scheduleStart: Date;
  /** Latest a block may run to (the dark window's end). */
  scheduleHardEnd: Date;
  moonIllumination: number;
  minAlt: number;
  visibleSkyMap: VisibleSkyMap | null;
  observerTimezone?: string;
  /** "Tonight" or a formatted date, for the headline and confirm button. */
  nightLabel: string;
  /** Whether "clear existing blocks first" starts ticked. Off when filling a
   *  single gap, since the point there is to keep what is already scheduled. */
  defaultClearFirst?: boolean;
  /** How many blocks are already scheduled for this night. Drives the
   *  "replace existing plan" checkbox and the confirmation before a replace. */
  existingPlanCount?: number;
  isDark: boolean;
  /** Apply the plan: optionally clear the night first, then create blocks. */
  onApply: (blocks: PlanBlock[], clearFirst: boolean) => Promise<void> | void;
  onClose: () => void;
}

type SplitMode = 'perObject' | 'count';

/** Cloud-cover ceilings offered for "avoid cloudy hours". 60 % matches the
 *  server default. */
const CLOUD_THRESHOLDS = [30, 45, 60, 75] as const;


/** 7Timer seeing 1-5 → label key. */
function seeingKey(seeing: number): string {
  if (seeing <= 1.5) return 'autoPlanModal.seeingExcellent';
  if (seeing <= 2.5) return 'autoPlanModal.seeingGood';
  if (seeing <= 3.5) return 'autoPlanModal.seeingAverage';
  return 'autoPlanModal.seeingPoor';
}

const FOCUS_OPTIONS: { value: AutoPlanFocus; labelKey: string }[] = [
  { value: 'all', labelKey: 'autoPlanModal.focusAnything' },
  { value: 'galaxies', labelKey: 'autoPlanModal.focusGalaxies' },
  { value: 'nebulas', labelKey: 'autoPlanModal.focusNebulae' },
  { value: 'clusters', labelKey: 'autoPlanModal.focusClusters' },
];

const HALF_HOUR = 30 * 60_000;
/** Altitude-equivalent degrees of randomness for a Shuffle: wide enough for any object up in the slot to win. */
const SHUFFLE_JITTER = 40;
/** The start/end selects reach this far before dusk and after dawn, so the user
 *  can image into twilight on either side of the dark window. */
const GRID_PAD = 2 * 60 * 60_000;

const alignCeil = (ms: number) => Math.ceil(ms / HALF_HOUR) * HALF_HOUR;
const alignFloor = (ms: number) => Math.floor(ms / HALF_HOUR) * HALF_HOUR;

/**
 * Epoch-ms marks on the :00 / :30 grid within [lo, hi]. Aligning to a 30-minute
 * epoch boundary lands on the hour and half hour in any whole/half-hour
 * timezone. Falls back to the raw bounds when the window is too short to hold
 * two distinct marks, so the start/end selects always have something to show.
 */
function halfHourGrid(lo: number, hi: number): number[] {
  const first = alignCeil(lo);
  const out: number[] = [];
  for (let t = first; t <= hi; t += HALF_HOUR) out.push(t);
  return out.length >= 2 ? out : [lo, hi];
}

/** The start/end selects' grid for a window: the dark window plus GRID_PAD of twilight on each side. */
function nightGrid(scheduleStart: Date, scheduleHardEnd: Date): number[] {
  return halfHourGrid(scheduleStart.getTime() - GRID_PAD, scheduleHardEnd.getTime() + GRID_PAD);
}

/**
 * The default start and end, snapped onto the grid so each select shows its value. Opened after dawn, "now" is
 * later than the window's end: an unsnapped start fell off the start list (the select showed its first option)
 * and the end matched nothing (an empty select). Start is the last grid point at or before the wanted start that
 * leaves room for one block; end the first grid point after start at or past the wanted end, else the last one.
 */
function defaultRange(grid: number[], scheduleStart: Date, scheduleHardEnd: Date): { start: number; end: number } {
  const wantStart = alignCeil(scheduleStart.getTime());
  const starts = grid.slice(0, -1);
  const start = [...starts].reverse().find(t => t <= wantStart) ?? starts[0];
  const wantEnd = Math.max(alignFloor(scheduleHardEnd.getTime()), start + HALF_HOUR);
  const end = grid.find(t => t > start && t >= wantEnd) ?? grid[grid.length - 1];
  return { start, end };
}

export function AutoPlanModal({
  targets,
  observerLat,
  observerLon,
  scheduleStart,
  scheduleHardEnd,
  moonIllumination,
  minAlt,
  visibleSkyMap,
  observerTimezone,
  nightLabel,
  defaultClearFirst = true,
  existingPlanCount = 0,
  isDark,
  onApply,
  onClose,
}: AutoPlanModalProps) {
  const { t } = useTranslation('planner');
  const [step, setStep] = useState<'setup' | 'preview'>('setup');
  // Start / end are stored as epoch ms picked from the night's time grid, so
  // they cross midnight and respect the observer timezone without any wall-clock
  // parsing. Default to the full available window.
  // Defaults sit on the actual dark window (dusk → dawn); the selects below let
  // the user pull each end up to 2 hours into twilight.
  const [initialRange] = useState(() => defaultRange(nightGrid(scheduleStart, scheduleHardEnd), scheduleStart, scheduleHardEnd));
  const [startMs, setStartMs] = useState(initialRange.start);
  const [endMs, setEndMs] = useState(initialRange.end);
  // Settings → Planner. With "Remember my Plan My Night choices" on, the choices below start where they were left.
  const prefs = usePlannerPreferences();
  const [remembered] = useState(readPlanMyNightChoices);
  // With the server's ranking a block is as long as its object needs, and the length here is only a ceiling on it.
  const ranked = useBestSettings().data?.ruleOn === true;
  const [asNeeded, setAsNeeded] = useState(true);
  const [notWorthIt, setNotWorthIt] = useState(false);
  const [splitMode, setSplitMode] = useState<SplitMode>(remembered?.splitMode ?? 'perObject');
  const [minutesPerObject, setMinutesPerObject] = useState(remembered?.minutesPerObject ?? 90);
  const [objectCount, setObjectCount] = useState(remembered?.objectCount ?? 4);
  const [focus, setFocus] = useState<AutoPlanFocus>(
    PLAN_FOCUSES.find(f => f === remembered?.focus) ?? 'all',
  );
  const [unimagedOnly, setUnimagedOnly] = useState(remembered?.unimagedOnly ?? false);
  const [avoidClouds, setAvoidClouds] = useState(remembered?.avoidClouds ?? true);
  const [maxCloudCover, setMaxCloudCover] = useState<number>(remembered?.maxCloudCover ?? 60);
  const [narrowband, setNarrowband] = useState(shootsNarrowband);
  const [weather, setWeather] = useState<PlanWeatherSummary | null>(null);
  const [favorGoals, setFavorGoals] = useState(remembered?.favorGoals ?? true);
  const [goalsSummary, setGoalsSummary] = useState<PlanGoalsSummary | null>(null);
  const [clearFirst, setClearFirst] = useState(defaultClearFirst);
  const [blocks, setBlocks] = useState<PlanBlock[]>([]);
  const [applying, setApplying] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);

  // Integration goals ride along with each candidate, so the server can
  // favor unfinished campaigns and leave finished ones out. The switch only
  // shows when at least one candidate has goals.
  const progressFor = useIntegrationProgress();

  // How each target fills the field of the telescope the planner follows, sent with it so the plan leans toward
  // what frames well and away from what would be lost in the frame or need a mosaic.
  const { t: tCatalogs } = useTranslation('catalogs');
  const { fov, telescopeId } = usePlannerTelescope();
  const fitById = useMemo(() => {
    const map = new Map<string, FitAssessment>();
    for (const target of targets) {
      const fit = classifyFit(fov, objectExtentArcmin(null, target.majorAxisArcmin, target.minorAxisArcmin));
      if (fit) map.set(target.id, fit);
    }
    return map;
  }, [targets, fov]);
  const fittedTargets = useMemo<PlanCandidate[]>(
    () => targets.map(target => ({ ...target, frameFit: fitById.get(target.id)?.tag ?? null })),
    [targets, fitById],
  );

  // Goals judged by signal-to-noise (Settings → Planner): each goal object's estimate, read only in that mode.
  const snrObjectIds = useMemo(() => {
    if (prefs.goalsBy !== 'snr') return [];
    const ids = new Set<string>();
    for (const target of targets) {
      const progress = progressFor(target.id);
      if (progress) ids.add(progress.objectId);
    }
    return [...ids];
  }, [prefs.goalsBy, targets, progressFor]);
  const snrEstimates = useQueries({
    queries: snrObjectIds.map(id => ({
      queryKey: ['object-snr', id],
      queryFn: () => getObjectSignalToNoise(id),
      staleTime: 60_000,
      retry: false,
    })),
    // Structurally shared, so the plan's inputs only change when an estimate does.
    combine: results => results.map(r => r.data),
  });
  const snrHoursLeft = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const estimate of snrEstimates) {
      if (!estimate) continue;
      for (const f of estimate.filters) map.set(`${estimate.objectId}|${f.filter ?? ''}`, f.hoursLeft);
    }
    return map;
  }, [snrEstimates]);

  const targetsWithGoals = useMemo<PlanCandidate[]>(
    () => fittedTargets.map(target => {
      const progress = progressFor(target.id);
      if (!progress) return target;
      return {
        ...target,
        goals: progress.filters.map(f => ({
          filter: f.filter, goalSec: f.goalSec, remainingSec: f.remainingSec,
          ...(prefs.goalsBy === 'snr' ? { snrHoursLeft: snrHoursLeft.get(`${progress.objectId}|${f.filter ?? ''}`) ?? null } : {}),
        })),
      };
    }),
    [fittedTargets, progressFor, prefs.goalsBy, snrHoursLeft],
  );

  // Kept for next time when the user asked for it (savePlanMyNightChoices does nothing otherwise).
  useEffect(() => {
    if (!prefs.rememberChoices) return;
    savePlanMyNightChoices({ splitMode, minutesPerObject, objectCount, focus, unimagedOnly, avoidClouds, maxCloudCover, favorGoals });
  }, [prefs.rememberChoices, splitMode, minutesPerObject, objectCount, focus, unimagedOnly, avoidClouds, maxCloudCover, favorGoals]);
  const anyGoals = useMemo(() => targetsWithGoals.some(t => t.goals), [targetsWithGoals]);

  const build = useCallback(
    (jitter: number, avoidIds?: string[]) => {
      const s = Math.min(startMs, endMs);
      const e = Math.max(startMs, endMs);
      const windowMinutes = (e - s) / 60_000;

      const slotMinutes =
        splitMode === 'perObject'
          ? minutesPerObject
          : Math.max(15, Math.round(windowMinutes / Math.max(1, objectCount) / 5) * 5);
      const maxObjects =
        splitMode === 'perObject'
          ? Math.max(1, Math.floor(windowMinutes / slotMinutes))
          : objectCount;

      return generateNightPlanWithWeather({
        targets: anyGoals && favorGoals ? targetsWithGoals : fittedTargets,
        observerLat,
        observerLon,
        windowStart: new Date(s),
        windowEnd: new Date(e),
        slotMinutes: ranked && (splitMode === 'count' || asNeeded) ? undefined : slotMinutes,
        maxObjects: ranked && splitMode === 'perObject' && asNeeded ? 12 : maxObjects,
        minAlt,
        moonIllumination,
        visibleSkyMap,
        focus,
        unimagedOnly,
        jitter,
        avoidIds,
        useForecast: avoidClouds,
        maxCloudCover,
        favorGoals: anyGoals && favorGoals,
        // Unchecked leaves it out, so a narrowband filter in Gear still counts.
        narrowbandCapable: narrowband ? true : undefined,
        telescopeId: telescopeId ?? undefined,
        preferences: plannerPreferencesForRequest(prefs),
      });
    },
    [ranked, asNeeded, startMs, endMs, splitMode, minutesPerObject, objectCount, focus, unimagedOnly, avoidClouds, maxCloudCover, narrowband, fittedTargets, targetsWithGoals, anyGoals, favorGoals, observerLat, observerLon, minAlt, moonIllumination, visibleSkyMap, telescopeId, prefs],
  );

  /** Every object any take of this plan has shown, so a shuffle can move on from them. */
  const shownIds = useRef(new Set<string>());

  const handleBuild = useCallback(async () => {
    setBuilding(true);
    setBuildError(null);
    try {
      const result = await build(0);
      shownIds.current = new Set(result.blocks.map(b => b.target.id));
      setBlocks(result.blocks);
      setNotWorthIt(result.notWorthIt);
      setWeather(result.weather);
      setGoalsSummary(result.goals);
      setStep('preview');
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : t('autoPlanModal.buildFailed'));
    } finally {
      setBuilding(false);
    }
  }, [build, t]);

  const handleShuffle = useCallback(async () => {
    setBuilding(true);
    setBuildError(null);
    try {
      // Wide enough jitter that any object up in the slot can win, and the earlier takes' objects stand aside,
      // so each shuffle shows something new until the night runs out of candidates.
      const result = await build(SHUFFLE_JITTER, [...shownIds.current]);
      for (const b of result.blocks) shownIds.current.add(b.target.id);
      setBlocks(result.blocks);
      setWeather(result.weather);
      setGoalsSummary(result.goals);
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : t('autoPlanModal.buildFailed'));
    } finally {
      setBuilding(false);
    }
  }, [build, t]);

  const runApply = useCallback(async () => {
    setApplying(true);
    setApplyError(null);
    try {
      await onApply(blocks, clearFirst);
      onClose();
    } catch (err) {
      // Without this a failed apply (a dropped request part-way through the
      // create loop) closed nothing and said nothing — a half-applied plan
      // looked done.
      setApplyError(err instanceof Error ? err.message : t('autoPlanModal.applyFailed'));
    } finally {
      setApplying(false);
      setConfirmReplace(false);
    }
  }, [blocks, clearFirst, onApply, onClose, t]);

  // Replacing an existing plan is destructive, so make the user say so first.
  // Merging (clearFirst off) or an empty night applies straight away.
  const handleApply = useCallback(() => {
    if (clearFirst && existingPlanCount > 0) {
      setConfirmReplace(true);
      return;
    }
    void runApply();
  }, [clearFirst, existingPlanCount, runApply]);

  // formatHm already guards a bad/unrecognized timeZone (see its own
  // comment) rather than duplicating that try/catch here.
  const fmtTime = (d: Date) => formatHm(d, observerTimezone);

  // :00 / :30 grid, labeled in the observer's local time, reaching 2 hours
  // before dusk and after dawn so twilight imaging can be scheduled.
  const timeOptions = useMemo(
    () => nightGrid(scheduleStart, scheduleHardEnd).map(ms => ({ ms, label: fmtTime(new Date(ms)) })),
    // fmtTime is pure given observerTimezone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduleStart, scheduleHardEnd, observerTimezone],
  );

  // Start can be any grid point except the last (need room for one block);
  // end must come after the chosen start.
  const startOptions = timeOptions.slice(0, -1);
  const endOptions = timeOptions.filter(o => o.ms > startMs);
  const durationHours = Math.max(0, (endMs - startMs) / 3_600_000);

  const handleStartChange = (v: number) => {
    setStartMs(v);
    if (v >= endMs) setEndMs(timeOptions.find(o => o.ms > v)?.ms ?? timeOptions[timeOptions.length - 1].ms);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const surface = isDark ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900';
  const subtle = isDark ? 'text-slate-400' : 'text-slate-600';
  const chipIdle = isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200';
  // Choice chips (design reference section 6): full round, 4px 10px, 12px / 500.
  const chip = 'px-2.5 py-1 text-xs font-medium rounded-full transition-colors';
  const divider = isDark ? 'border-slate-800' : 'border-slate-200';
  const sectionHeading = 'text-sm font-medium flex items-center gap-2';
  const headingIcon = 'w-4 h-4 text-accent-400';
    const errorText = `text-xs ${isDark ? 'text-danger-500' : 'text-danger-600'}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <BodyScrollLock />
      <div
        className={`relative rounded-3xl shadow-2xl max-w-2xl w-full max-h-[92vh] overflow-hidden flex flex-col ${surface}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className={`relative px-6 py-5 border-b ${divider}`}>
          <button
            onClick={onClose}
            className={`absolute top-4 right-4 inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
              isDark ? 'text-slate-300 hover:bg-slate-800 hover:text-slate-100' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
            aria-label={t('autoPlanModal.close')}
          >
            <X className="w-5 h-5" />
          </button>
          <h2 className="font-display text-xl font-bold flex items-center gap-2 pr-12">
            <Sparkles className="w-5 h-5 text-slate-400" />
            {t('autoPlanModal.title')}
          </h2>
          <p className={`text-sm mt-1 ${subtle}`}>
            {step === 'setup'
              ? t('autoPlanModal.setupSubtitle', { nightLabel })
              : t('autoPlanModal.previewSubtitle', { count: blocks.length, nightLabel })}
          </p>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {step === 'setup' ? (
            <>
              {/* Start / end time */}
              <section className="space-y-2">
                <div className={sectionHeading}>
                  <Clock className={headingIcon} />
                  {t('autoPlanModal.whenToImage')}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1 block">
                    <span className={`text-xs ${subtle}`}>{t('autoPlanModal.start')}</span>
                    <Select
                      isDark={isDark}
                      value={startMs}
                      onChange={(e) => handleStartChange(Number(e.target.value))}
                    >
                      {startOptions.map((o) => (
                        <option key={o.ms} value={o.ms}>{o.label}</option>
                      ))}
                    </Select>
                  </label>
                  <label className="space-y-1 block">
                    <span className={`text-xs ${subtle}`}>{t('autoPlanModal.end')}</span>
                    <Select
                      isDark={isDark}
                      value={endMs}
                      onChange={(e) => setEndMs(Number(e.target.value))}
                    >
                      {endOptions.map((o) => (
                        <option key={o.ms} value={o.ms}>{o.label}</option>
                      ))}
                    </Select>
                  </label>
                </div>
                <div className={`text-xs tabular-nums ${subtle}`}>
                  {t('autoPlanModal.durationHint', { hours: durationHours.toFixed(1) })}
                </div>
              </section>

              {/* Split mode */}
              <section className="space-y-3">
                <div id="auto-plan-split" className={sectionHeading}>
                  <Hourglass className={headingIcon} />
                  {t('autoPlanModal.howToSplit')}
                </div>
                <div role="group" aria-labelledby="auto-plan-split" className={segmentGroup(isDark)}>
                  <button
                    type="button"
                    onClick={() => setSplitMode('perObject')}
                    aria-pressed={splitMode === 'perObject'}
                    className={segment(isDark, splitMode === 'perObject')}
                  >
                    <Clock className="w-3.5 h-3.5" />
                    {t('autoPlanModal.timePerObject')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSplitMode('count')}
                    aria-pressed={splitMode === 'count'}
                    className={segment(isDark, splitMode === 'count')}
                  >
                    <Hash className="w-3.5 h-3.5" />
                    {t('autoPlanModal.numberOfObjects')}
                  </button>
                </div>

                {splitMode === 'perObject' ? (
                  <div className="flex gap-1.5 flex-wrap">
                    {ranked && (
                      <button onClick={() => setAsNeeded(true)} aria-pressed={asNeeded} className={`${chip} ${asNeeded ? choiceSelected(isDark) : chipIdle}`}>
                        {t('best.asNeeded')}
                      </button>
                    )}
                    {[30, 60, 90, 120, 150, 180].map((m) => (
                      <button
                        key={m}
                        onClick={() => { setMinutesPerObject(m); setAsNeeded(false); }}
                        aria-pressed={(!ranked || !asNeeded) && minutesPerObject === m}
                        className={`${chip} ${
                          (!ranked || !asNeeded) && minutesPerObject === m ? choiceSelected(isDark) : chipIdle
                        }`}
                      >
                        {t('autoPlanModal.minutesShort', { count: m })}
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="flex items-center gap-3">
                    <input
                      type="range"
                      min={1}
                      max={12}
                      step={1}
                      value={objectCount}
                      onChange={(e) => setObjectCount(Number(e.target.value))}
                      aria-label={t('autoPlanModal.numberOfObjects')}
                      className="flex-1 accent-accent-500"
                    />
                    <span className="text-sm font-medium w-20 text-right tabular-nums">
                      {t('autoPlanModal.objectCount', { count: objectCount })}
                    </span>
                  </div>
                )}
              </section>

              {/* Focus */}
              <section className="space-y-2">
                <div className={sectionHeading}>
                  <Telescope className={headingIcon} />
                  {t('autoPlanModal.focusPrompt')}
                </div>
                <div className="flex gap-1.5 flex-wrap">
                  {FOCUS_OPTIONS.map((o) => (
                    <button
                      key={o.value}
                      onClick={() => setFocus(o.value)}
                      aria-pressed={focus === o.value}
                      className={`${chip} ${
                        focus === o.value ? choiceSelected(isDark) : chipIdle
                      }`}
                    >
                      {t(o.labelKey)}
                    </button>
                  ))}
                </div>
              </section>

              {/* Unimaged only */}
              <Checkbox checked={unimagedOnly} onChange={setUnimagedOnly}>
                <span>{t('autoPlanModal.unimagedOnly')}</span>
              </Checkbox>

              {/* Integration goals: favor unfinished campaigns. */}
              {anyGoals && (
                <Checkbox checked={favorGoals} onChange={setFavorGoals}>
                  <span>{t('autoPlanModal.favorGoals')}</span>
                </Checkbox>
              )}

              {/* Weather: skip slots the forecast says are cloudy. */}
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Checkbox checked={avoidClouds} onChange={setAvoidClouds}>
                  <span>{t('autoPlanModal.avoidClouds')}</span>
                </Checkbox>
                {avoidClouds && (
                  <Select
                    isDark={isDark}
                    value={maxCloudCover}
                    onChange={(e) => setMaxCloudCover(Number(e.target.value))}
                    aria-label={t('autoPlanModal.cloudThresholdLabel')}
                    className="w-auto"
                  >
                    {CLOUD_THRESHOLDS.map(v => (
                      <option key={v} value={v}>{t('autoPlanModal.cloudThreshold', { pct: v })}</option>
                    ))}
                  </Select>
                )}
              </div>
              <Checkbox
                checked={narrowband}
                onChange={on => {
                  setNarrowband(on);
                  try { setUiSetting(NARROWBAND_KEY, on ? '1' : '0'); } catch { /* private mode: the choice just won't persist */ }
                }}
              >
                <span>{t('autoPlanModal.narrowbandCapable')}</span>
              </Checkbox>
              {buildError && <p className={errorText}>{buildError}</p>}
            </>
          ) : (
            <>
              {weather?.requested && !weather.used && (
                <p className={`flex items-center gap-1.5 text-xs ${subtle}`}>
                  <CloudOff className="w-3.5 h-3.5 shrink-0" />
                  {t('autoPlanModal.forecastUnavailable')}
                </p>
              )}
              {weather?.used && weather.skippedSlots.length > 0 && (
                <div className={`rounded-xl px-3 py-2 text-xs ${isDark ? 'bg-slate-800/60 text-slate-300' : 'bg-slate-100 text-slate-700'}`}>
                  <div className="flex items-center gap-1.5 font-medium">
                    <Cloud className="w-3.5 h-3.5 shrink-0" />
                    {t('autoPlanModal.skippedCloudy', { pct: weather.maxCloudCover })}
                  </div>
                  <div className={`mt-0.5 tabular-nums ${subtle}`}>
                    {mergeSkipped(weather.skippedSlots)
                      .map(r => t('autoPlanModal.skippedRange', { start: fmtTime(r.start), end: fmtTime(r.end), pct: r.cloudCover }))
                      .join(' · ')}
                  </div>
                </div>
              )}
              {goalsSummary?.requested && goalsSummary.complete.length > 0 && (
                <p className={`flex items-center gap-1.5 text-xs ${subtle}`}>
                  <Check className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
                  {t('autoPlanModal.goalsComplete', {
                    names: goalsSummary.complete.map(o => formatObjectName(o.id, o.name)).join(', '),
                  })}
                </p>
              )}
              {blocks.length === 0 ? (
                <div className={`text-center py-10 ${subtle}`}>
                  <Moon className="w-8 h-8 mx-auto mb-3 opacity-50" />
                  <p className="text-sm">
                    {weather?.used && weather.skippedSlots.length > 0
                      ? t('autoPlanModal.allCloudy')
                      : notWorthIt ? t('best.notWorthIt') : t('autoPlanModal.noFreshTargets')}
                  </p>
                  <p className="text-xs mt-1">{t('autoPlanModal.tryDifferent')}</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {blocks.map((b) => (
                    <div
                      key={`${b.target.id}-${b.start.getTime()}`}
                      className={`flex items-center gap-3 rounded-xl p-2.5 border ${
                        isDark ? 'border-slate-800 bg-slate-800/40' : 'border-slate-200 bg-slate-50'
                      }`}
                    >
                      <CatalogPicture
                        src={getCatalogThumbnailUrl(b.target.id, b.target.majorAxisArcmin)}
                        alt=""
                        loading="lazy"
                        className="w-12 h-12 rounded-lg object-cover bg-slate-800 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-sm truncate">
                          {formatObjectName(b.target.id, b.target.name)}
                        </div>
                        <div className={`flex items-center gap-1.5 text-xs ${subtle}`}>
                          <span className="truncate">{b.target.type}</span>
                          {(() => {
                            const fit = fitById.get(b.target.id);
                            if (!fit) return null;
                            const strings = fitDisplayStrings(fit, tCatalogs);
                            return <FitBadge tag={fit.tag} label={strings.short} title={strings.label} isDark={isDark} />;
                          })()}
                        </div>
                        <div className="flex items-center gap-3 mt-1 text-[0.6875rem]">
                          <span className="inline-flex items-center gap-1 text-accent-500">
                            <ArrowUp className="w-3 h-3" />
                            {Math.round(b.meanAlt)}°
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 ${
                              b.moonVerdict === 'caution' ? 'text-amber-500' : isDark ? 'text-slate-400' : 'text-slate-500'
                            }`}
                          >
                            <Moon className="w-3 h-3" />
                            {b.moonSeparation === Infinity ? t('autoPlanModal.moonDown') : t('autoPlanModal.awayDeg', { deg: Math.round(b.moonSeparation) })}
                          </span>
                          {b.filterBand && (
                            <span
                              className={`rounded-lg px-1 font-semibold ${
                                b.filterBand === 'narrowband'
                                  ? isDark ? 'bg-violet-500/15 text-violet-300' : 'bg-violet-50 text-violet-700'
                                  : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
                              }`}
                              title={t(`scheduledImagingBlock.band.${b.filterBand}`)}
                            >
                              {t(`scheduledImagingBlock.bandShort.${b.filterBand}`)}
                            </span>
                          )}
                          {b.filter !== undefined && b.filterRemainingSec !== undefined && (
                            <span
                              className={`inline-flex items-center gap-1 tabular-nums ${isDark ? 'text-accent-300' : 'text-accent-700'}`}
                              title={t('autoPlanModal.goalFilterTitle', {
                                filter: b.filter ?? t('integrationRemaining.noFilter'),
                                duration: formatDuration(b.filterRemainingSec),
                              })}
                            >
                              <Hourglass className="w-3 h-3" />
                              {t('integrationRemaining.left', {
                                duration: formatDuration(b.filterRemainingSec),
                                filter: b.filter ?? t('integrationRemaining.noFilter'),
                              })}
                            </span>
                          )}
                          {b.sky && (
                            <span
                              className={`inline-flex items-center gap-1 ${
                                b.sky.cloudCover > 30 ? 'text-amber-500' : isDark ? 'text-slate-400' : 'text-slate-500'
                              }`}
                              title={b.sky.dewRisk ? t('autoPlanModal.dewRisk') : undefined}
                            >
                              <Cloud className="w-3 h-3" />
                              {t('autoPlanModal.cloudPct', { pct: b.sky.cloudCover })}
                            </span>
                          )}
                          {b.sky?.seeing != null && (
                            <span className={`inline-flex items-center gap-1 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                              <Wind className="w-3 h-3" />
                              {t(seeingKey(b.sky.seeing))}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className={`text-right text-xs shrink-0 ${subtle}`}>
                        <div className="font-medium">{fmtTime(b.start)}</div>
                        <div className="opacity-70">{fmtTime(b.end)}</div>
                      </div>
                    </div>
                  ))}
                  {/* A number asked for is a ceiling: say so, or a short plan looks broken. */}
                  {splitMode === 'count' && blocks.length < objectCount && (
                    <p className={`text-xs ${subtle}`}>{t('autoPlanModal.fewerThanAsked', { count: objectCount })}</p>
                  )}
                </div>
              )}

              {blocks.length > 0 && existingPlanCount > 0 && (
                <Checkbox className="!min-h-0 !gap-2 !text-xs" checked={clearFirst} onChange={setClearFirst}>
                  <span className={subtle}>
                    {t('autoPlanModal.replaceExisting', { count: existingPlanCount, nightLabel })}
                  </span>
                </Checkbox>
              )}
            </>
          )}
        </div>

        {applyError && (
          <p className={`px-6 pb-2 -mt-1 ${errorText}`}>{applyError}</p>
        )}

        {/* Footer */}
        <div className={`px-6 py-4 border-t flex items-center gap-2 ${divider}`}>
          {step === 'setup' ? (
            <>
              <button
                onClick={onClose}
                className={buttonClass('secondary', 'md', isDark)}
              >
                {t('autoPlanModal.cancel')}
              </button>
              <button
                onClick={handleBuild}
                disabled={building}
                className={buttonClass('primary', 'md', isDark, 'ml-auto')}
              >
                <Sparkles className="w-4 h-4" />
                {building ? t('autoPlanModal.building') : t('autoPlanModal.buildMyPlan')}
              </button>
            </>
          ) : (
            <>
              <button
                onClick={() => setStep('setup')}
                className={buttonClass('secondary', 'md', isDark)}
              >
                {t('autoPlanModal.back')}
              </button>
              {blocks.length > 0 && (
                <button
                  onClick={handleShuffle}
                  disabled={building}
                  className={buttonClass('secondary', 'md', isDark)}
                >
                  <Shuffle className="w-4 h-4" />
                  {t('autoPlanModal.shuffle')}
                </button>
              )}
              <button
                onClick={handleApply}
                disabled={blocks.length === 0 || applying || building}
                className={buttonClass('primary', 'md', isDark, 'ml-auto')}
              >
                {applying ? t('autoPlanModal.adding') : t('autoPlanModal.addTo', { nightLabel })}
              </button>
            </>
          )}
        </div>
      </div>

      {confirmReplace && (
        <ConfirmModal
          title={t('autoPlanModal.replaceTitle', { nightLabel })}
          message={t('autoPlanModal.replaceMessage', { count: existingPlanCount, nightLabel, newCount: blocks.length })}
          confirmLabel={t('autoPlanModal.replace')}
          pending={applying}
          onConfirm={() => { void runApply(); }}
          onCancel={() => setConfirmReplace(false)}
        />
      )}
    </div>
  );
}

