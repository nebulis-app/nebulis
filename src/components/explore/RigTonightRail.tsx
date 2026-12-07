/**
 * "Tonight for this rig": what one telescope, in one optical configuration, should shoot tonight, and why
 * (GET /explore/rig-tonight). Objects in progress come first when they fit; each card says why it is there: the goal
 * it serves, how long it is up (with the meridian flip for a rig that flips), and the filter tonight's Moon suits.
 *
 * "Open in Planner" also points the Planner's framing at this rig, so the object is framed and its flip marked for
 * the telescope it was suggested for.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Telescope } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { listTelescopes } from '../../lib/api/telescopes';
import { getRigTonight, type RigTonightReason, type RigTonightRow } from '../../lib/api/explore';
import { readFovSetup, telescopeIdOfFovProfile, telescopeProfileOptionId, writeFovSetup, type ResolvedFov } from '../../lib/telescopeFov';
import { formatHm } from '../../lib/timeFormat';
import { setUiSetting } from '../../lib/uiSettings';
import { formatDuration } from '../../lib/captureMetrics';
import { Select } from '../ui/Select';
import { ExploreCard } from './ExploreCard';
import type { useExploreActions } from './useExploreActions';

const PICK_KEY = 'nebulis-explore-rig';

interface Pick { telescopeId: string; configId: string | null }

function readPick(): Pick | null {
  try {
    const raw = localStorage.getItem(PICK_KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    if (v && typeof v === 'object' && typeof (v as Pick).telescopeId === 'string') {
      const configId = (v as Pick).configId;
      return { telescopeId: (v as Pick).telescopeId, configId: typeof configId === 'string' ? configId : null };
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
  upLabel?: string;
  observerTimezone?: string;
  actions: ReturnType<typeof useExploreActions>;
  scheduledTimes: Map<string, string>;
  onOpenRow: (rows: RigTonightRow[], id: string) => void;
}

export function RigTonightRail({ siteId, sitesReady, fov, night, upLabel, observerTimezone, actions, scheduledTimes, onOpenRow }: Props) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, staleTime: 60_000 });
  const active = useMemo(() => (telescopes.data ?? []).filter(s => !s.archivedAt), [telescopes.data]);

  // The rig last picked here, else the one the framing follows, else the first telescope.
  const [stored, setStored] = useState<Pick | null>(readPick);
  const pick = useMemo<Pick | null>(() => {
    if (active.length === 0) return null;
    if (stored && active.some(s => s.id === stored.telescopeId)) return stored;
    // A configuration only when the framing names one by choice; otherwise the telescope's active one (the server's
    // default), not the first in the list that the resolved framing falls back to.
    const saved = readFovSetup().profileId;
    const framed = telescopeIdOfFovProfile(fov.profileId);
    const scope = active.find(s => s.id === framed) ?? active[0];
    const chosen = saved && telescopeIdOfFovProfile(saved) === scope.id ? configIdOfFovProfile(saved) : null;
    return { telescopeId: scope.id, configId: chosen };
  }, [active, stored, fov.profileId]);

  const query = useQuery({
    queryKey: ['explore-rig-tonight', siteId, pick?.telescopeId, pick?.configId, night],
    queryFn: () => getRigTonight({ telescopeId: pick!.telescopeId, configId: pick!.configId, siteId, night, limit: 12 }),
    enabled: sitesReady && pick !== null,
    staleTime: 60_000,
  });

  if (active.length === 0 || !pick) return null;
  const data = query.data;
  if (data && !data.locationSet) return null;
  const rows = data?.results ?? [];
  const scope = active.find(s => s.id === pick.telescopeId);
  const configs = data?.configs ?? scope?.opticalConfigs?.map(c => ({ id: c.id, name: c.name, focalLengthMm: c.focalLengthMm })) ?? [];

  const choose = (next: Pick) => {
    setStored(next);
    writePick(next);
  };

  const heading = `font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`;
  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <section aria-labelledby="explore-rig">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id="explore-rig" className={heading}>{t('explore.rig.title')}</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Select
            size="sm"
            className="w-auto max-w-full"
            aria-label={t('explore.rig.telescope')}
            value={pick.telescopeId}
            onChange={e => choose({ telescopeId: e.target.value, configId: null })}
          >
            {active.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          {configs.length > 1 && (
            <Select
              size="sm"
              className="w-auto max-w-full"
              aria-label={t('explore.rig.config')}
              value={data?.telescope.configId ?? pick.configId ?? ''}
              onChange={e => choose({ telescopeId: pick.telescopeId, configId: e.target.value || null })}
            >
              {configs.map(c => <option key={c.id} value={c.id}>{t('explore.rig.configOption', { name: c.name, focal: Math.round(c.focalLengthMm) })}</option>)}
            </Select>
          )}
        </div>
      </div>

      {data && data.telescope.fov === null && (
        <p className={`mb-3 text-sm ${subtle}`}>{t('explore.rig.noOptics')}</p>
      )}

      {query.isLoading ? (
        <p className={`text-sm ${subtle}`}>{t('explore.rig.loading')}</p>
      ) : rows.length === 0 ? (
        <p className={`inline-flex items-center gap-2 text-sm ${subtle}`}><Telescope className="h-4 w-4" />{t('explore.rig.empty')}</p>
      ) : (
        <div className="thin-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-2">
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
                writeFovSetup({ ...readFovSetup(), profileId: telescopeProfileOptionId(pick.telescopeId, data?.telescope.configId ?? null) });
                navigate('/planner', { state: { searchQuery: row.id, ...(night ? { focusDate: night } : {}) } });
              }}
              upLabel={upLabel}
              planning={actions.planning === row.id}
              planNote={actions.notes[row.id]}
              scheduledLabel={scheduledTimes.get(row.id)}
              why={<RigWhy reason={row.rig} moonIllumination={data?.moonIllumination ?? null} timeZone={observerTimezone} />}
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
