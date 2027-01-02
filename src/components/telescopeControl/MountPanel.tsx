import { useEffect, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Compass, Crosshair, Info, Moon, Orbit, ParkingSquare, Search, Sun, X } from 'lucide-react';
import { SessionPanel } from '../ui/Panel';
import { Tip } from '../ui/Tip';
import type { ScopeTelemetry } from '../../lib/api/seestarScope';
import {
  nudgeSeestar,
  parkSeestar,
  searchSolarSystem,
  slewSeestar,
  unparkSeestar,
  type SeestarStatus,
  type SolarBodyId,
  type SolarSearchResult,
} from '../../lib/api/seestarControl';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { formatDecDms, formatRaHms, parseCoordinatePair, parseDecDegrees, parseRaHours, raLooksLikeDegrees } from '../../lib/seestarCoords';
import { exploreSearch } from '../../lib/api/explore';
import { DEC_EXAMPLE, MICRO_LABEL, RA_EXAMPLE, buttonClasses, inputClasses } from './styles';
import { OpenArmButton } from './OpenArmButton';
import { PickedPosition } from './PickedPosition';
import { NowImagingInfoModal } from './NowImagingInfoModal';
import { imageTargetNow } from './imageTargetNow';
import { NATIVE_IMAGING_KEY } from './ops/helpers';
import type { ImageNowMosaic } from './ControlObjectModal';
import type { PlannerTarget } from '../../lib/api/planner';
import { Select } from '../ui/Select';

/** A command's label, so the page can say what is happening while it waits (the page-wide Stop must stay unlabeled). */
export type RunLabel = 'slew' | 'openArm' | 'closeArm';
export type RunCommand = (fn: () => Promise<SeestarStatus>, label?: RunLabel) => void;

interface PanelProps {
  isDark: boolean;
  /** Telescope profile id. */
  id: string;
  status: SeestarStatus;
  /** True while a command is in flight, or the viewer cannot control the telescope. */
  disabled: boolean;
  run: RunCommand;
  /** What the telescope reports over its control channel: whether the arm is up and how it is mounted. Null without a connection key. */
  telemetry?: ScopeTelemetry | null;
  /** A run is going, so a mount that is not tracking is a problem and not just an idle telescope. */
  imaging?: boolean;
  /** Rows that share this card instead of having a box of their own: the quick controls above the mount, the sky below it. */
  above?: ReactNode;
  below?: ReactNode;
}

/** The position in the Go to boxes. `name` is the catalog entry it was picked from, null when typed in. */
export interface GoToTarget {
  ra: number;
  dec: number;
  name: string | null;
  /** The catalog object's type, when the position came from the catalog or was resolved to one. */
  objectType?: string | null;
  /** Set when the position is where the Moon, the Sun or a planet is now. The telescope has its own view for these. */
  solarBody?: SolarBodyId | null;
}

/** A solar system search result as a line: what it is, how bright, and whether it is up. */
function solarSummary(r: SolarSearchResult, t: (key: string, values?: Record<string, unknown>) => string): string {
  const parts = [t(`telescopeControl.goto.solar.${r.kind}`)];
  if (r.magnitude !== null) parts.push(t('telescopeControl.goto.solar.magnitude', { value: r.magnitude }));
  if (r.altitudeDeg !== null) {
    parts.push(r.altitudeDeg > 0 ? t('telescopeControl.goto.solar.up', { altitude: Math.round(r.altitudeDeg) }) : t('telescopeControl.goto.solar.down'));
  }
  return parts.join(' \u00b7 ');
}

const SOLAR_ICON = { moon: Moon, sun: Sun, planet: Orbit } as const;

/** What the Go to form shows once something is picked: the object the position came from, so the person sees what will be sent. */
interface PickedInfo {
  title: string;
  subtitle: string;
  /** Catalog sky picture; null for the Moon, Sun and planets, which show an icon. */
  thumbUrl: string | null;
  solarKind: SolarSearchResult['kind'] | null;
}

/** Fractions of the mount's reported maximum axis speed. */
const NUDGE_SPEEDS = [
  { id: 'slow', fraction: 0.05 },
  { id: 'medium', fraction: 0.25 },
  { id: 'fast', fraction: 1 },
] as const;
const NUDGE_SECONDS = [0.5, 1, 2] as const;

/**
 * Sign of each arrow on the two mount axes of the telescope's own nudge
 * command. If an arrow moves the wrong way on the scope, flip its sign here
 * and nowhere else.
 */
const ARROW_AXIS = {
  up: { axis: 1, sign: 1 },
  down: { axis: 1, sign: -1 },
  left: { axis: 0, sign: -1 },
  right: { axis: 0, sign: 1 },
} as const;

export function MountPanel({ isDark, id, status, disabled, run, telemetry = null, imaging = false, above, below }: PanelProps) {
  const { t } = useTranslation('settings');
  const { mount } = status;
  const usable = mount.connected && !disabled;
  // The telescope refuses tracking and arm changes while it images (the server answers 409), so they wait with the reason in a tooltip
  // instead of looking clickable and failing.
  const locked = imaging;
  const lockedHint = t('telescopeControl.mount.lockedHint');
  // On a Seestar "parked" is the arm folded down; the page says arm, the word Setup and the readiness check use.
  const armClosed = mount.atPark === true;
  const notTracking = mount.connected && mount.tracking === false && !armClosed && !mount.slewing;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const pointing = telemetry?.pointing ?? null;
  const degrees = (n: number) => `${Math.round(n)}\u00b0`;
  const raText = mount.ra === null ? '-' : formatRaHms(mount.ra);
  const decText = mount.dec === null ? '-' : formatDecDms(mount.dec);
  const mountMode = telemetry?.mount.eqMode == null ? null : t(telemetry.mount.eqMode ? 'telescopeControl.scope.mode.eq' : 'telescopeControl.scope.mode.altAz');
  return (
    <SessionPanel title={t('telescopeControl.mount.title')} icon={Compass} hideHeader className="!p-3">
      {/* A row that has nothing to show renders nothing, and the empty wrapper hides itself with its line. */}
      <div className={`mb-2 border-b pb-2 empty:hidden ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>{above}</div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
          <Compass className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <h2 className={`font-display text-[0.875rem] font-semibold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('telescopeControl.mount.title')}</h2>
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {mount.slewing && <Chip isDark={isDark} tone="accent">{t('telescopeControl.mount.slewing')}</Chip>}
            {armClosed && <Chip isDark={isDark}>{t('telescopeControl.mount.armClosed')}</Chip>}
            {/* Read-only here: the telescope refuses a tracking change while it images, so the switch is on Instruments. */}
            {!armClosed && !mount.slewing && mount.connected && mount.tracking !== null && (
              <Chip isDark={isDark} tone={notTracking ? 'accent' : 'neutral'}>
                {t(notTracking ? 'telescopeControl.mount.notTracking' : 'telescopeControl.mount.tracking')}
              </Chip>
            )}
            {mountMode && <span className={muted}>{mountMode}</span>}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <Tip text={locked ? lockedHint : armClosed ? t('telescopeControl.mount.openArmHint') : t('telescopeControl.mount.closeArmHint')} describe={false}>
            <button
              type="button"
              disabled={!usable || locked}
              className={`${buttonClasses(isDark)} !px-2.5 !py-1 !text-xs`}
              onClick={() => run(() => (armClosed ? unparkSeestar(id) : parkSeestar(id)), armClosed ? 'openArm' : 'closeArm')}
            >
              <ParkingSquare className="h-3.5 w-3.5" aria-hidden="true" />
              {armClosed ? t('telescopeControl.mount.openArm') : t('telescopeControl.mount.closeArm')}
            </button>
          </Tip>
        </div>
      </div>
      {/* Where it points: altitude and azimuth first, which say whether it is clear of the trees; then the sky position. A folded arm
          points at nothing, so its position is meaningless and is left out until it opens. */}
      {!armClosed && (
        <p className="mt-1.5 min-w-0 truncate pl-[1.625rem] font-display tabular-nums text-xs" aria-label={`${t('telescopeControl.mount.ra')} ${raText}, ${t('telescopeControl.mount.dec')} ${decText}`}>
          {pointing?.altDeg != null && (
            <>
              <span className={`font-sans text-[0.6875rem] ${muted}`}>{t('telescopeControl.mount.altShort')}</span>{' '}
              <span className="whitespace-nowrap">{degrees(pointing.altDeg)}</span>
              {pointing.azDeg != null && (
                <>
                  <span className={`ml-3 font-sans text-[0.6875rem] ${muted}`}>{t('telescopeControl.mount.azShort')}</span>{' '}
                  <span className="whitespace-nowrap">{degrees(pointing.azDeg)}</span>
                </>
              )}
              <span className={`mx-2 ${muted}`} aria-hidden="true">/</span>
            </>
          )}
          <span className={`font-sans text-[0.6875rem] ${muted}`}>{t('telescopeControl.mount.raShort')}</span>{' '}
          <span className="whitespace-nowrap">{raText}</span>
          <span className={`ml-3 font-sans text-[0.6875rem] ${muted}`}>{t('telescopeControl.mount.decShort')}</span>{' '}
          <span className="whitespace-nowrap">{decText}</span>
        </p>
      )}
      <div className={`mt-2 border-t pt-2 empty:hidden ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>{below}</div>
    </SessionPanel>
  );
}

function Chip({ isDark, tone = 'neutral', children }: { isDark: boolean; tone?: 'neutral' | 'accent'; children: React.ReactNode }) {
  const color = tone === 'accent'
    ? 'bg-accent-500/15 text-accent-500'
    : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600';
  return <span className={`rounded-full px-2 py-0.5 ${color}`}>{children}</span>;
}

/** Search, position and Go to. Lives in the mission card's Aim step. */
export function GotoForm({ isDark, usable, run, id, onTargetChange, initialTarget = null, armFolded = false, onOpenArm, openArmDisabled = false, imaging }: {
  isDark: boolean; usable: boolean; run: RunCommand; id: string; onTargetChange?: (target: GoToTarget | null) => void;
  /** A position to start with, such as one picked from Best right now. A different pick remounts the form with a new key. */
  initialTarget?: GoToTarget | null;
  /** The telescope reports its arm folded (which it also calls parked); say how to make the controls usable again. */
  armFolded?: boolean;
  /** Opens the arm from the folded-arm note. */
  onOpenArm?: () => void;
  openArmDisabled?: boolean;
  /** For "Image now" in the picked object's popup. */
  imaging: { blockedReason: string | null; onBeforeStart: (next?: { id: string; name: string }) => Promise<boolean> };
}) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const [showDetails, setShowDetails] = useState(false);
  const startNow = useMutation({
    mutationFn: async ({ target, mosaic }: { target: PlannerTarget; mosaic: ImageNowMosaic }) => {
      if (!(await imaging.onBeforeStart({ id: target.id, name: target.commonNames[0] ?? target.name }))) return false;
      queryClient.setQueryData(NATIVE_IMAGING_KEY(id), await imageTargetNow(id, target, mosaic));
      return true;
    },
    onSuccess: started => { if (started) setShowDetails(false); },
  });
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [ra, setRa] = useState(() => (initialTarget ? formatRaHms(initialTarget.ra) : ''));
  const [dec, setDec] = useState(() => (initialTarget ? formatDecDms(initialTarget.dec) : ''));
  // The catalog entry the position came from. Typing in either box makes it a position of the person's own, with no name.
  const [pickedName, setPickedName] = useState<string | null>(initialTarget?.name ?? null);
  // The Moon, Sun or planet the position came from. It goes with the name: typing a position of one's own clears both.
  const [pickedSolar, setPickedSolar] = useState<SolarBodyId | null>(initialTarget?.solarBody ?? null);
  // The picked entry's own type. Asking the catalog what is at that position instead can answer with a brighter neighbor.
  const [pickedType, setPickedType] = useState<string | null>(initialTarget?.objectType ?? null);
  // How the pick looks in the card. Null for a pick that arrived as a bare name (Best right now), which the card builds itself.
  const [pickedInfo, setPickedInfo] = useState<PickedInfo | null>(null);
  // Most runs start from the search or Best now, so the position boxes stay folded until asked for.
  const [showCoords, setShowCoords] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const results = useQuery({
    // The same search Explore uses: a catalog number (M42, NGC 1976, Sh2-281), a common name (Orion), or a name that is part of one.
    queryKey: ['seestar-goto-search', debounced],
    queryFn: () => exploreSearch(debounced, { limit: 8 }),
    enabled: debounced.length >= 2,
    staleTime: 60_000,
  });

  // "Go to Uranus" and "moon": these move, so they are not in the catalog and come from the server with where they are now.
  const solar = useQuery({
    queryKey: ['seestar-goto-solar', id, debounced],
    queryFn: () => searchSolarSystem(id, debounced),
    enabled: debounced.length >= 2,
    staleTime: 30_000,
  });
  const solarResults = solar.data?.results ?? [];

  const raHours = parseRaHours(ra);
  const decDegrees = parseDecDegrees(dec);
  const valid = raHours !== null && decDegrees !== null;
  const touched = ra.trim() !== '' || dec.trim() !== '';
  // "05 35 17 -05 23 28" typed or pasted in the search box: offered as the first result, ahead of any catalog match.
  const typedPair = parseCoordinatePair(search);
  // How each box was read, shown under it when the text is not already written that way, so "83.82°" shows as hours.
  const raRead = raHours !== null ? formatRaHms(raHours) : null;
  const decRead = decDegrees !== null ? formatDecDms(decDegrees) : null;

  function applyTypedPair(pair: { ra: number; dec: number }) {
    setRa(formatRaHms(pair.ra)); setDec(formatDecDms(pair.dec));
    setPickedName(null); setPickedSolar(null); setPickedType(null); setPickedInfo(null);
    setShowCoords(true); setSearch('');
  }

  useEffect(() => {
    onTargetChange?.(raHours !== null && decDegrees !== null ? { ra: raHours, dec: decDegrees, name: pickedName, solarBody: pickedSolar, objectType: pickedType } : null);
  }, [raHours, decDegrees, pickedName, pickedSolar, pickedType, onTargetChange]);

  // A pick replaces the search box with a card saying what was picked; the X forgets it and brings the search back.
  const card: PickedInfo | null = pickedName === null ? null : pickedInfo ?? (pickedSolar
    ? { title: t(`telescopeControl.mission.native.solar.${pickedSolar}`), subtitle: '', thumbUrl: null, solarKind: pickedSolar === 'moon' ? 'moon' : pickedSolar === 'sun' ? 'sun' : 'planet' }
    : { title: pickedName, subtitle: '', thumbUrl: getCatalogThumbnailUrl(pickedName), solarKind: null });
  const CardIcon = card?.solarKind ? SOLAR_ICON[card.solarKind] : null;

  function clearPick() {
    setRa(''); setDec(''); setPickedName(null); setPickedSolar(null); setPickedType(null); setPickedInfo(null); setSearch('');
  }
  const muted = isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800';

  return (
    <div className="space-y-2">
      <h3 className="sr-only">{t('telescopeControl.goto.title')}</h3>
      {card && (
        <div className={`flex items-center gap-3 rounded-lg border p-2 ${isDark ? 'border-slate-700 bg-slate-800/50' : 'border-slate-200 bg-slate-50'}`}>
          {CardIcon ? (
            <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-lg ${isDark ? 'bg-slate-950 text-accent-400' : 'bg-slate-100 text-accent-600'}`}>
              <CardIcon className="h-6 w-6" aria-hidden="true" />
            </span>
          ) : card.thumbUrl ? (
            <img src={card.thumbUrl} alt="" className="h-12 w-12 shrink-0 rounded-lg bg-slate-950 object-cover" />
          ) : null}
          <span className="min-w-0 flex-1" data-testid="goto-picked">
            {card.solarKind ? (
              <span className="block truncate text-sm font-semibold">{card.title}</span>
            ) : (
              <button type="button" onClick={() => setShowDetails(true)} className="block max-w-full truncate text-left text-sm font-semibold hover:text-accent-500 hover:underline focus-visible:outline-2 focus-visible:outline-accent-500">
                {card.title}
              </button>
            )}
            {card.subtitle && <span className="block truncate text-xs opacity-70">{card.subtitle}</span>}
            {raHours !== null && decDegrees !== null && <PickedPosition ra={raHours} dec={decDegrees} />}
          </span>
          {/* The Moon, Sun and planets are not catalog objects, so there is no popup for them. */}
          {!card.solarKind && (
            <Tip text={t('telescopeControl.best.details')} describe={false} className="inline-flex shrink-0">
              <button type="button" onClick={() => setShowDetails(true)} aria-label={t('telescopeControl.best.details')} className={`${buttonClasses(isDark)} shrink-0 !p-1.5`}>
                <Info className="h-4 w-4" aria-hidden="true" />
              </button>
            </Tip>
          )}
          <Tip text={t('telescopeControl.goto.clearPick')} describe={false} className="inline-flex shrink-0">
            <button
              type="button"
              onClick={clearPick}
              aria-label={t('telescopeControl.goto.clearPick')}
              className={`${buttonClasses(isDark)} shrink-0 !p-1.5`}
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tip>
        </div>
      )}
      {!card && <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 opacity-50" aria-hidden="true" />
        <input
          type="search"
          value={search}
          onChange={e => setSearch(e.target.value)}
          placeholder={t('telescopeControl.goto.searchPlaceholder')}
          aria-label={t('telescopeControl.goto.searchLabel')}
          className={`${inputClasses(isDark)} w-full pl-8`}
        />
      </div>}
      {!card && typedPair && (
        <button
          type="button"
          data-testid="goto-typed-coordinates"
          className={`${buttonClasses(isDark)} w-full justify-start !gap-3 !py-1 text-left`}
          onClick={() => applyTypedPair(typedPair)}
        >
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${isDark ? 'bg-slate-950 text-accent-400' : 'bg-slate-100 text-accent-600'}`}>
            <Crosshair className="h-5 w-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{t('telescopeControl.goto.typedCoordinates')}</span>
            <span className="block truncate font-display tabular-nums text-xs opacity-70">{formatRaHms(typedPair.ra)} · {formatDecDms(typedPair.dec)}</span>
          </span>
        </button>
      )}
      {!card && debounced.length >= 2 && results.data && (
        results.data.results.length === 0 && solarResults.length === 0
          ? (typedPair ? null : <p className="text-xs opacity-70">{t('telescopeControl.goto.noResults')}</p>)
          : (

            <ul className="space-y-1">
              {solarResults.map(r => {
                const Icon = SOLAR_ICON[r.kind];
                return (
                  <li key={`solar-${r.id}`}>
                    <button
                      type="button"
                      className={`${buttonClasses(isDark)} w-full justify-start !gap-3 !py-1 text-left`}
                      onClick={() => { setRa(formatRaHms(r.ra)); setDec(formatDecDms(r.dec)); setPickedName(r.name); setPickedSolar(r.id); setPickedType(null); setPickedInfo({ title: t(`telescopeControl.mission.native.solar.${r.id}`), subtitle: solarSummary({ ...r, altitudeDeg: null }, t), thumbUrl: null, solarKind: r.kind }); setSearch(''); }}
                    >
                      <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg ${isDark ? 'bg-slate-950 text-accent-400' : 'bg-slate-100 text-accent-600'}`}>
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{t(`telescopeControl.mission.native.solar.${r.id}`)}</span>
                        <span className="block truncate text-xs opacity-70">{solarSummary(r, t)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
              {results.data.results.map(r => {
                // The common name leads when there is one, with the catalog number after it. With none, the number leads, so it is
                // never written twice. The other designations and the kind of object follow.
                const commonName = r.name && r.name.toUpperCase() !== r.id.toUpperCase() ? r.name : null;
                const others = [commonName ? r.id : null, ...r.aliases.slice(0, 2)].filter((d): d is string => d !== null);
                const kind = [r.type, r.constellation].filter(Boolean).join(' \u00b7 ');
                return (
                <li key={r.id}>
                  <button
                    type="button"
                    className={`${buttonClasses(isDark)} w-full justify-start !gap-3 !py-1 text-left`}
                    onClick={() => { setRa(formatRaHms(r.ra)); setDec(formatDecDms(r.dec)); setPickedName(r.id); setPickedSolar(null); setPickedType(r.type || null); setPickedInfo({ title: commonName ?? r.id, subtitle: [...others, kind].filter(Boolean).join(' \u00b7 '), thumbUrl: getCatalogThumbnailUrl(r.id, r.majorAxisArcmin), solarKind: null }); setSearch(''); }}
                  >
                    {/* The same sky picture the Planner shows, so the right object is picked at a glance. */}
                    <img
                      src={getCatalogThumbnailUrl(r.id, r.majorAxisArcmin)}
                      alt=""
                      loading="lazy"
                      className="h-11 w-11 shrink-0 rounded-lg bg-slate-950 object-cover"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{commonName ?? r.id}</span>
                      <span className="block truncate text-xs opacity-70">{[...others, kind].filter(Boolean).join(' \u00b7 ')}</span>
                    </span>
                  </button>
                </li>
                );
              })}
            </ul>
          )
      )}
      {!card && !showCoords && (
        <button type="button" onClick={() => setShowCoords(true)} className={`text-xs underline-offset-2 transition hover:underline ${muted}`}>
          {t('telescopeControl.goto.enterCoordinates')}
        </button>
      )}
      {showCoords && <div className="grid grid-cols-2 gap-2">
        <label className="text-xs">
          <span className={`mb-1 block opacity-70 ${MICRO_LABEL}`}>{t('telescopeControl.mount.ra')}</span>
          <input value={ra} onChange={e => { setRa(e.target.value); setPickedName(null); setPickedSolar(null); setPickedType(null); setPickedInfo(null); }} placeholder={RA_EXAMPLE} className={`${inputClasses(isDark)} w-full font-mono`} />
          {raRead && raRead !== ra.trim() && <span className="mt-1 block font-display tabular-nums opacity-70" data-testid="goto-ra-read">= {raRead}</span>}
        </label>
        <label className="text-xs">
          <span className={`mb-1 block opacity-70 ${MICRO_LABEL}`}>{t('telescopeControl.mount.dec')}</span>
          <input value={dec} onChange={e => { setDec(e.target.value); setPickedName(null); setPickedSolar(null); setPickedType(null); setPickedInfo(null); }} placeholder={DEC_EXAMPLE} className={`${inputClasses(isDark)} w-full font-mono`} />
          {decRead && decRead !== dec.trim() && <span className="mt-1 block font-display tabular-nums opacity-70" data-testid="goto-dec-read">= {decRead}</span>}
        </label>
      </div>}
      {showCoords && touched && !valid && (
        <p role="alert" className="text-xs text-red-500">
          {raHours === null && raLooksLikeDegrees(ra)
            ? t('telescopeControl.goto.raDegreesHint', { value: ra.trim() })
            : t('telescopeControl.goto.invalid')}
        </p>
      )}
      {/* Go to moves the telescope without imaging, for a picked object or a typed position. */}
      {pickedSolar === null && (valid || showCoords) && (
      <div className="flex gap-2">
        <button
          type="button"
          disabled={!usable || !valid}
          // With an object picked, Image below already goes to it, centers and stacks, so a go to alone is a quiet link, not a second main button.
          className={card ? `text-xs underline-offset-2 transition hover:underline disabled:opacity-50 ${muted}` : buttonClasses(isDark, 'accent')}
          onClick={() => {
            if (raHours === null || decDegrees === null) return;
            run(() => slewSeestar(id, raHours, decDegrees, pickedName), 'slew');
          }}
        >
          {!card && <Crosshair className="h-4 w-4" aria-hidden="true" />}
          {card ? t('telescopeControl.goto.goOnly') : t('telescopeControl.goto.go')}
        </button>
      </div>
      )}
      {armFolded && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className={`min-w-0 flex-1 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('telescopeControl.goto.unparkFirst')}</p>
          {onOpenArm && <OpenArmButton isDark={isDark} onOpen={onOpenArm} disabled={openArmDisabled} />}
        </div>
      )}
      {showDetails && pickedName !== null && pickedSolar === null && (
        <NowImagingInfoModal
          isDark={isDark}
          objectId={pickedName}
          onClose={() => setShowDetails(false)}
          imaging={{
            busy: startNow.isPending,
            blockedReason: imaging.blockedReason,
            error: startNow.error?.message ?? null,
            start: (target, mosaic) => startNow.mutate({ target, mosaic }),
          }}
        />
      )}
    </div>
  );
}

export function NudgePad({
  isDark, usable, maxRate, run, id, bare = false,
}: {
  isDark: boolean;
  usable: boolean;
  maxRate: { primary: number; secondary: number } | null;
  run: RunCommand;
  id: string;
  /** Without the divider and indent it has beside the Go to form, for use alone (in the stage's Move flyout). */
  bare?: boolean;
}) {
  const { t } = useTranslation('settings');
  const [speed, setSpeed] = useState<(typeof NUDGE_SPEEDS)[number]['id']>('medium');
  const [seconds, setSeconds] = useState<number>(1);
  const fraction = NUDGE_SPEEDS.find(s => s.id === speed)?.fraction ?? 0.25;

  function nudge(direction: keyof typeof ARROW_AXIS) {
    if (!maxRate) return;
    const { axis, sign } = ARROW_AXIS[direction];
    const rate = sign * fraction * (axis === 0 ? maxRate.primary : maxRate.secondary);
    run(() => nudgeSeestar(id, axis, rate, seconds));
  }

  const arrow = (direction: keyof typeof ARROW_AXIS, icon: React.ReactNode, label: string) => (
    <Tip text={label} describe={false} className="inline-flex">
      <button
        type="button"
        disabled={!usable}
        aria-label={label}
        className={`${buttonClasses(isDark)} h-10 w-10 !p-0`}
        onClick={() => nudge(direction)}
      >
        {icon}
      </button>
    </Tip>
  );

  return (
    <div className={bare ? 'space-y-2' : 'space-y-2 xl:border-l xl:pl-8 xl:border-slate-700/30'}>
      <h3 className="text-xs font-semibold opacity-70">{t('telescopeControl.nudge.title')}</h3>
      <div className="flex items-center gap-4">
        <div className="grid grid-cols-3 gap-1">
          <span />
          {arrow('up', <ArrowUp className="h-4 w-4" />, t('telescopeControl.nudge.up'))}
          <span />
          {arrow('left', <ArrowLeft className="h-4 w-4" />, t('telescopeControl.nudge.left'))}
          <span />
          {arrow('right', <ArrowRight className="h-4 w-4" />, t('telescopeControl.nudge.right'))}
          <span />
          {arrow('down', <ArrowDown className="h-4 w-4" />, t('telescopeControl.nudge.down'))}
          <span />
        </div>
        <div className="space-y-2 text-xs">
          <label className="block">
            <span className="mb-1 block opacity-70">{t('telescopeControl.nudge.speed')}</span>
            <Select value={speed} onChange={e => setSpeed(NUDGE_SPEEDS.find(s => s.id === e.target.value)?.id ?? 'medium')} isDark={isDark} size="sm">
              {NUDGE_SPEEDS.map(s => <option key={s.id} value={s.id}>{t(`telescopeControl.nudge.${s.id}`)}</option>)}
            </Select>
          </label>
          <label className="block">
            <span className="mb-1 block opacity-70">{t('telescopeControl.nudge.duration')}</span>
            <Select value={seconds} onChange={e => setSeconds(Number(e.target.value))} isDark={isDark} size="sm">
              {NUDGE_SECONDS.map(s => <option key={s} value={s}>{t('telescopeControl.nudge.seconds', { value: s })}</option>)}
            </Select>
          </label>
        </div>
      </div>
      {!maxRate && <p className="text-xs opacity-70">{t('telescopeControl.nudge.unavailable')}</p>}
    </div>
  );
}
