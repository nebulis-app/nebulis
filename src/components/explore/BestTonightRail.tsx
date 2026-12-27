/**
 * "Best tonight" on Explore -> Discover: one row with a telescope picker.
 *
 * - A telescope picked: what that telescope, in one optical configuration, should shoot tonight, and why
 *   (GET /explore/rig-tonight). Objects in progress come first when they fit; each card says why it is there: the
 *   goal it serves, how long it is up (with the meridian flip for a rig that flips), and the filter tonight's Moon
 *   suits. "Open in Planner" also points the Planner's framing at this rig, so the object is framed and its flip
 *   marked for the telescope it was suggested for.
 * - "Any telescope", or no telescope added: the best targets from the site (GET /explore/best-tonight), framed for
 *   the telescope the framing follows.
 *
 * It replaced two rows, "Tonight for this rig" and "Best tonight from your site", which answered the same question
 * and repeated each other (11 of 12 cards for a telescope with no optics).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowRight, Telescope } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { usePlannerPreferences } from '../../hooks/usePlannerPreferences';
import { listTelescopes } from '../../lib/api/telescopes';
import { getBestTonight, getRigTonight, type ExploreRow, type RigTonightReason } from '../../lib/api/explore';
import { readFovSetup, telescopeIdOfFovProfile, telescopeProfileOptionId, writeFovSetup, type ResolvedFov } from '../../lib/telescopeFov';
import { formatHm } from '../../lib/timeFormat';
import { setUiSetting } from '../../lib/uiSettings';
import { formatDuration } from '../../lib/captureMetrics';
import { Select } from '../ui/Select';
import { QueryFailure } from '../ui/QueryFailure';
import { failedQueries } from '../../lib/failedQuery';
import { ExploreCard } from './ExploreCard';
import { withNight } from './useExploreNight';
import type { useExploreActions } from './useExploreActions';

const PICK_KEY = 'nebulis-explore-rig';
/** The picker's value for "Any telescope". Telescope ids are UUIDs, so it cannot clash with one. */
const ANY = 'any';

/** `telescopeId` null is "Any telescope", picked on purpose. */
interface Pick { telescopeId: string | null; configId: string | null }

function readPick(): Pick | null {
  try {
    const raw = localStorage.getItem(PICK_KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === 'object' && 'telescopeId' in v) {
      const { telescopeId, configId } = v as { telescopeId: unknown; configId?: unknown };
      if (telescopeId === null) return { telescopeId: null, configId: null };
      if (typeof telescopeId === 'string') return { telescopeId, configId: typeof configId === 'string' ? configId : null };
    }
  } catch { /* a private window: start from the framing's telescope */ }
  return null;
}

function writePick(pick: Pick): void {
  try { setUiSetting(PICK_KEY, JSON.stringify(pick)); } catch { /* not remembered, still shown */ }
}

/** The config id a framing pick names (`telescope:<id>:<configId>`), if any. */
function configIdOfFovProfile(profileId: string): string | null {
  const parts = profileId.split(':');
  return parts.length === 3 ? parts[2] : null;
}

interface Props {
  siteId: string | null;
  sitesReady: boolean;
  fov: ResolvedFov;
  night: string | null;
  /** "Sat, Oct 11" when Explore is showing another night than tonight. */
  dateLabel?: string | null;
  upLabel?: string;
  observerTimezone?: string;
  actions: ReturnType<typeof useExploreActions>;
  scheduledTimes: Map<string, string>;
  onOpenRow: (rows: ExploreRow[], id: string) => void;
}

export function BestTonightRail({ siteId, sitesReady, fov, night, dateLabel, upLabel, observerTimezone, actions, scheduledTimes, onOpenRow }: Props) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, staleTime: 60_000 });
  const active = useMemo(() => (telescopes.data ?? []).filter(s => !s.archivedAt), [telescopes.data]);
  // Until the telescopes are known, which list to ask for is not known either.
  const scopesKnown = !telescopes.isPending;

  // The choice last made here (a telescope, or Any telescope), else the telescope the framing follows, else the first.
  const [stored, setStored] = useState<Pick | null>(readPick);
  // More cards sit past the right edge: a fade says so, and goes once the row is scrolled to its end.
  const scroller = useRef<HTMLDivElement>(null);
  const [moreRight, setMoreRight] = useState(false);
  const measureScroller = () => {
    const el = scroller.current;
    setMoreRight(!!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  };
  // After every render: the cards or the width may have changed. Setting the same value again does nothing.
  useEffect(measureScroller);
  const pick = useMemo<Pick>(() => {
    if (active.length === 0) return { telescopeId: null, configId: null };
    if (stored && (stored.telescopeId === null || active.some(s => s.id === stored.telescopeId))) return stored;
    // A configuration only when the framing names one by choice; otherwise the telescope's active one (the server's
    // default), not the first in the list that the resolved framing falls back to.
    const saved = readFovSetup().profileId;
    const framed = telescopeIdOfFovProfile(fov.profileId);
    const scope = active.find(s => s.id === framed) ?? active[0];
    const chosen = saved && telescopeIdOfFovProfile(saved) === scope.id ? configIdOfFovProfile(saved) : null;
    return { telescopeId: scope.id, configId: chosen };
  }, [active, stored, fov.profileId]);
  const telescopeId = pick.telescopeId;
  const isAny = telescopeId === null;

  const { moonTolerance, framing, imaged, avoidMeridian } = usePlannerPreferences();
  const preferences = { moonTolerance, framing, imaged, avoidMeridian };
  const rig = useQuery({
    queryKey: ['explore-rig-tonight', siteId, telescopeId, pick.configId, night, preferences],
    queryFn: () => getRigTonight({ telescopeId: telescopeId!, configId: pick.configId, siteId, night, limit: 12, preferences }),
    enabled: sitesReady && scopesKnown && !isAny,
    staleTime: 60_000,
  });
  const best = useQuery({
    queryKey: ['explore-best-tonight', siteId, fov.widthDeg, fov.heightDeg, night],
    queryFn: () => getBestTonight({ siteId, limit: 12, fov, night }),
    enabled: sitesReady && scopesKnown && isAny,
    staleTime: 60_000,
  });

  const choose = (next: Pick) => {
    setStored(next);
    writePick(next);
  };

  if (!scopesKnown) return null;
  const query = isAny ? best : rig;
  // No location: nothing is "up tonight", and Explore says so in its own banner.
  if (query.data && !query.data.locationSet) return null;
  const rigData = rig.data;
  const rows: ExploreRow[] = (isAny ? best.data?.results : rigData?.results) ?? [];
  const reasons = new Map((isAny ? [] : rigData?.results ?? []).map(r => [r.id, r.rig]));
  // With no telescope to pick, an empty site list hides the row, as it always has.
  if (isAny && active.length === 0 && query.isSuccess && rows.length === 0) return null;

  const scope = active.find(s => s.id === telescopeId);
  const configs = isAny ? [] : (rigData?.configs ?? scope?.opticalConfigs?.map(c => ({ id: c.id, name: c.name, focalLengthMm: c.focalLengthMm })) ?? []);

  const reasonFor = (id: string) => {
    const reason = reasons.get(id);
    return reason ? <RigWhy reason={reason} moonIllumination={rigData?.moonIllumination ?? null} timeZone={observerTimezone} /> : undefined;
  };

  const heading = `font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`;
  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <section aria-labelledby="explore-best">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id="explore-best" className={heading}>{dateLabel ? t('explore.best.titleOn', { date: dateLabel }) : t('explore.best.title')}</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          {active.length > 0 && (
            <Select
              size="sm"
              className="w-auto max-w-full"
              aria-label={t('explore.rig.telescope')}
              value={telescopeId ?? ANY}
              onChange={e => choose({ telescopeId: e.target.value === ANY ? null : e.target.value, configId: null })}
            >
              <option value={ANY}>{t('explore.best.anyTelescope')}</option>
              {active.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          )}
          {configs.length > 1 && telescopeId && (
            <Select
              size="sm"
              className="w-auto max-w-full"
              aria-label={t('explore.rig.config')}
              value={rigData?.telescope.configId ?? pick.configId ?? ''}
              onChange={e => choose({ telescopeId, configId: e.target.value || null })}
            >
              {configs.map(c => <option key={c.id} value={c.id}>{t('explore.rig.configOption', { name: c.name, focal: Math.round(c.focalLengthMm) })}</option>)}
            </Select>
          )}
          <Link to={withNight('/explore/all?visibility=tonight&sort=tonight', night)} className="inline-flex items-center gap-1 whitespace-nowrap text-sm font-medium text-accent-600 hover:underline">
            {t('explore.best.seeAll')}<ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {!isAny && rigData && rigData.telescope.fov === null && (
        <p className={`mb-3 text-sm ${subtle}`}>{t('explore.rig.noOptics', { name: scope?.name ?? '' })}</p>
      )}

      {query.isLoading ? (
        <p className={`text-sm ${subtle}`}>{isAny ? t('explore.best.loading') : t('explore.rig.loading')}</p>
      ) : failedQueries([query]).length > 0 ? (
        <QueryFailure queries={[query]} compact />
      ) : rows.length === 0 ? (
        isAny ? (
          <p className={`inline-flex items-center gap-2 text-sm ${subtle}`}><Telescope className="h-4 w-4" />{t('explore.best.empty')}</p>
        ) : (
          <div className={`flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3 text-sm ${isDark ? 'border-slate-800 bg-slate-900 text-slate-300' : 'border-slate-200 bg-white text-slate-600'}`}>
            <Telescope className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">{t('explore.rig.empty', { name: scope?.name ?? '' })}</span>
            <button
              type="button"
              onClick={() => choose({ telescopeId: null, configId: null })}
              className={`rounded-xl bg-action/10 px-3 py-1.5 text-xs font-semibold ${isDark ? 'text-action' : 'text-accent-600'} ring-1 ring-inset ring-action/30 transition hover:bg-action hover:text-action-ink hover:ring-transparent`}
            >
              {t('explore.best.showAny')}
            </button>
          </div>
        )
      ) : (
        <div
          ref={scroller}
          onScroll={measureScroller}
          className={`thin-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-2 ${moreRight ? '[mask-image:linear-gradient(to_right,black_calc(100%-4rem),transparent)]' : ''}`}
        >
          {rows.map(row => (
            <ExploreCard
              key={row.id}
              compact
              row={row}
              isDark={isDark}
              inWishlist={actions.wishlist.idSet.has(row.id)}
              onOpen={() => onOpenRow(rows, row.id)}
              onAdd={() => actions.addRow(row)}
              onPlanTonight={() => void actions.planTonight(row)}
              onOpenPlanner={() => {
                // The Planner frames and marks flips for the telescope its framing follows: make it this one.
                if (telescopeId) writeFovSetup({ ...readFovSetup(), profileId: telescopeProfileOptionId(telescopeId, rigData?.telescope.configId ?? null) });
                navigate('/planner', { state: { searchQuery: row.id, ...(night ? { focusDate: night } : {}) } });
              }}
              upLabel={upLabel}
              planning={actions.planning === row.id}
              planNote={actions.notes[row.id]}
              scheduledLabel={scheduledTimes.get(row.id)}
              why={reasonFor(row.id)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** The card's reasons, one short line each: the goal or past nights, the hours up, the filter. */
export function RigWhy({ reason, moonIllumination, timeZone }: { reason: RigTonightReason; moonIllumination: number | null; timeZone?: string }) {
  const { t } = useTranslation('catalogs');
  const lines: string[] = [];
  if (reason.goal) {
    const left = formatDuration(reason.goal.remainingSec);
    lines.push(reason.goal.filter
      ? t('explore.rig.why.goal', { filter: reason.goal.filter, left })
      : t('explore.rig.why.goalNoFilter', { left }));
  } else if (reason.nightsWithRig > 0) {
    lines.push(t('explore.rig.why.started', { count: reason.nightsWithRig }));
  }
  const range = `${formatHm(new Date(reason.usableFrom), timeZone)}–${formatHm(new Date(reason.usableTo), timeZone)}`;
  const hours = reason.usableHours.toFixed(1);
  lines.push(reason.flip
    ? t('explore.rig.why.upFlip', { range, hours, flip: formatHm(new Date(reason.flip.at), timeZone), pause: reason.flip.pauseMinutes })
    : t('explore.rig.why.up', { range, hours }));
  const through = reason.filters.length > 0 ? reason.filters.slice(0, 2).join(', ') : null;
  const moon = moonIllumination ?? 0;
  if (reason.band === 'narrowband') {
    lines.push(through
      ? t('explore.rig.why.narrowbandThrough', { filters: through, moon })
      : t('explore.rig.why.narrowband', { moon }));
  } else if (moon < 30) {
    lines.push(through ? t('explore.rig.why.darkThrough', { filters: through }) : t('explore.rig.why.dark'));
  } else {
    lines.push(reason.moonSeparation !== null
      ? t('explore.rig.why.broadbandMoon', { moon, separation: Math.round(reason.moonSeparation) })
      : t('explore.rig.why.broadbandMoonDown', { moon }));
  }
  return (
    <ul className="space-y-0.5">
      {lines.map(line => <li key={line} className="leading-snug">{line}</li>)}
    </ul>
  );
}
