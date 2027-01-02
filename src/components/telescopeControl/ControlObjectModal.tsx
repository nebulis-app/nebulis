import { Tip } from '../ui/Tip';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, Frame, Loader2, Moon, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { TonightAltitudeChart } from '../TonightAltitudeChart';
import { SkyChart } from '../planner/SkyChart';
import { FitBadge } from '../FitBadge';
import { FilterRecommendationPanel } from '../ui/FilterRecommendationPanel';
import { FramingModal } from '../catalogs/FramingModal';
import { FRAMING_MOSAIC_ENABLED } from '../../lib/framingMosaic';
import { getCatalogObjectInfo } from '../../lib/api/catalog';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { formatHm } from '../../lib/timeFormat';
import { buildObservingWindow } from '../../lib/altaz';
import { checkMoonProximity } from '../../lib/moonProximity';
import { filterRecommendations } from '../../lib/filterRecommendations';
import { bandForObjectType } from '../../lib/filterBands';
import { classifyFit, fitDisplayStrings, objectExtentArcmin } from '../../lib/telescopeFov';
import { useResolvedFov } from '../../hooks/useResolvedFov';
import type { PlannerTarget } from '../../lib/api/planner';

/** A native Seestar mosaic: the field multiplier (1.1 to 2.0), the frame turn on screen and how far the sky picture was turned. Null is a single frame. */
export type ImageNowMosaic = { scale: number; angle: number; starMapAngle: number } | null;

interface Props {
  isDark: boolean;
  target: PlannerTarget;
  /** Where the altitude curve and sky are drawn for. Without a location they are left out. */
  site: { lat: number; lon: number; timeZone?: string; moonIllumination?: number; minAlt?: number } | null;
  /** Starts a run on the telescope. The same action as the row's Image button, with an optional native mosaic.
   *  Left out for the object already being imaged: the popup is then information only, with no actions. */
  imaging?: { busy: boolean; blockedReason: string | null; error: string | null; start: (mosaic: ImageNowMosaic) => void };
  onClose: () => void;
  /** Where the planner stopped looking. A set time equal to it means the object is still up then. */
  darkEnd?: string | null;
}

/**
 * What the Best now list knows about one object, in the same layout as the Planner's popup: picture, facts, description, filter advice,
 * tonight's altitude, the Moon, and where it sits in the sky. Its two actions are for the telescope in front of you: Image now, and
 * Framing & Mosaic, which offers the Seestar's native mosaic and an Image now of its own.
 */
export function ControlObjectModal({ isDark, target, site, imaging, onClose, darkEnd }: Props) {
  const { t } = useTranslation('settings');
  const { t: tPlanner } = useTranslation('planner');
  const { t: tCatalogs } = useTranslation('catalogs');
  const m = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.best.${key}`, values);
  const [framingOpen, setFramingOpen] = useState(false);
  const [descExpanded, setDescExpanded] = useState(false);
  const info = useQuery({
    queryKey: ['catalog-info', target.id],
    queryFn: () => getCatalogObjectInfo(target.id),
    staleTime: 5 * 60_000,
  });
  const title = target.commonNames[0] ?? target.name;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const time = (iso: string | null): string => (iso ? formatHm(new Date(iso), site?.timeZone) : '-');
  const description = info.data?.description?.trim() ?? '';
  const filterRec = info.data?.type?.trim() ? filterRecommendations(info.data.type) : null;
  const facts = [
    target.type,
    target.constellation,
    target.magnitude !== null ? `mag ${target.magnitude.toFixed(1)}` : null,
    info.data?.size ?? null,
    info.data?.distance ?? null,
  ].filter(Boolean);

  const fov = useResolvedFov();
  const fit = useMemo(() => classifyFit(fov, objectExtentArcmin(null, target.majorAxisArcmin, target.minorAxisArcmin)), [fov, target.majorAxisArcmin, target.minorAxisArcmin]);
  const fitStrings = useMemo(() => (fit ? fitDisplayStrings(fit, tCatalogs) : null), [fit, tCatalogs]);

  // The sky is drawn at the highest point tonight, as the Planner does, or now when that is not known.
  const bestTime = useMemo(() => (target.maxAltTime ? new Date(target.maxAltTime) : new Date()), [target.maxAltTime]);
  // Dragging across the altitude chart moves the sky to that moment; letting go returns it to the highest point.
  const [scrubTime, setScrubTime] = useState<Date | null>(null);
  const skyTime = scrubTime ?? bestTime;

  // Worst case Moon distance across tonight's dark window, for broadband and narrowband.
  const moon = useMemo(() => {
    if (!site || site.moonIllumination == null) return null;
    const { start, end } = buildObservingWindow(new Date(), site.lat, site.lon, site.timeZone);
    const check = (band: 'broadband' | 'narrowband') =>
      checkMoonProximity(target.ra, target.dec, site.lat, site.lon, start, end, site.moonIllumination ?? 0, 10, site.timeZone, band);
    return { broadband: check('broadband'), narrowband: check('narrowband') };
  }, [site, target.ra, target.dec]);

  const outline = `inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition ${isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`;
  const filled = `inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition bg-action hover:bg-action-hover disabled:cursor-not-allowed disabled:opacity-50 ${isDark ? 'text-slate-950' : 'text-action-ink'}`;
  const borderColor = isDark ? 'border-slate-700/40' : 'border-slate-200';

  return (
    <>
      <Modal
        isOpen
        // The Framing & Mosaic window is a second overlay with its own Escape handler; one press must not close both.
        onClose={() => { if (!framingOpen) onClose(); }}
        title={title}
        className={`flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl shadow-2xl ${isDark ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900'}`}
      >
        <div className={`flex shrink-0 items-start justify-between gap-4 border-b p-5 ${borderColor}`}>
          <div className="min-w-0">
            <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold tracking-tight">
              <span>{target.id}</span>
              {title !== target.id && <span className={`text-base font-medium ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{title}</span>}
              {fit && fitStrings && <FitBadge tag={fit.tag} label={fitStrings.short} title={fitStrings.label} isDark={isDark} />}
              {target.isAlreadyImaged && <span className="rounded-full bg-emerald-500 px-2 py-0.5 text-[0.6875rem] font-medium text-white">{m('imaged')}</span>}
            </h2>
            <p className={`mt-1 text-xs ${muted}`}>{facts.join(' · ')}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={m('close')} className={`shrink-0 rounded-lg p-2 ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}>
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          <div className="flex items-start gap-4">
            <img
              src={getCatalogThumbnailUrl(target.id, target.majorAxisArcmin, 240, 240)}
              alt=""
              className={`h-36 w-36 shrink-0 rounded-xl object-cover ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`}
            />
            <div className="min-w-0">
              <p className={`text-sm leading-relaxed ${descExpanded ? '' : 'line-clamp-3'} ${description ? (isDark ? 'text-slate-300' : 'text-slate-600') : muted}`}>
                {description || (info.isPending ? m('loading') : m('noDescription'))}
              </p>
              {description.length > 220 && (
                <button type="button" onClick={() => setDescExpanded(v => !v)} aria-expanded={descExpanded} className={`mt-2 text-xs ${muted} hover:underline`}>
                  {descExpanded ? tPlanner('plannerPage.descLess') : tPlanner('plannerPage.descMore')}
                </button>
              )}
              {info.data?.wikiUrl && (
                <a href={info.data.wikiUrl} target="_blank" rel="noopener noreferrer" className="mt-2 block text-xs text-accent-500 hover:underline">
                  {tPlanner('plannerPage.readMoreWikipedia')}
                </a>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-4">
              {filterRec && <FilterRecommendationPanel recommendations={filterRec} isDark={isDark} />}
              {site && (
                <TonightAltitudeChart
                  fill
                  ra={target.ra}
                  dec={target.dec}
                  lat={site.lat}
                  lon={site.lon}
                  minAlt={site.minAlt}
                  moonIllumination={site.moonIllumination}
                  moonBand={bandForObjectType(info.data?.type)}
                  moonCaption
                  timeZone={site.timeZone}
                  isDark={isDark}
                  onScrub={p => setScrubTime(p ? p.time : null)}
                />
              )}
              <p className={`text-xs tabular-nums ${muted}`}>
                {m(darkEnd && target.setsAt === darkEnd ? 'tonightUpAtDawn' : 'tonight', { now: Math.round(target.altNow), peak: Math.round(target.maxAlt), peakTime: time(target.maxAltTime), riseTime: time(target.risesAt), setTime: time(target.setsAt) })}
              </p>
              {moon && (
                <div className={`flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-xs leading-snug ${
                  moon.broadband.verdict === 'ok' && moon.narrowband.verdict === 'ok'
                    ? isDark ? 'bg-slate-800/50 text-slate-400' : 'bg-slate-100 text-slate-500'
                    : 'border border-amber-500/30 bg-amber-500/10 text-amber-500'
                }`}>
                  <Moon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {moon.broadband.verdict === 'ok' && moon.narrowband.verdict === 'ok' ? (
                    <div>{tPlanner('plannerPage.moonAllFine', { percent: Math.round(site?.moonIllumination ?? 0) })}</div>
                  ) : (
                    <div className="space-y-0.5">
                      <div>{tPlanner('plannerPage.moonTonight', { percent: Math.round(site?.moonIllumination ?? 0) })}</div>
                      {(['broadband', 'narrowband'] as const).map(band => {
                        const c = moon[band];
                        return (
                          <div key={band}>
                            <span className="font-medium">{tPlanner(`plannerPage.moonBand.${band}`)}</span>{' '}
                            {c.verdict === 'ok'
                              ? tPlanner('plannerPage.moonBandOk')
                              : tPlanner('plannerPage.moonBandWarning', { deg: Math.round(c.minSeparation), time: c.worstAt ? formatHm(c.worstAt, site?.timeZone) : '', min: Math.round(c.threshold) })}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div>
              {site ? (
                <SkyChart objectName={title} ra={target.ra} dec={target.dec} lat={site.lat} lon={site.lon} time={skyTime} isDark={isDark} />
              ) : (
                <div className={`flex aspect-square items-center justify-center rounded-xl border px-4 text-center text-sm ${isDark ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-slate-50'} ${muted}`}>
                  {tPlanner('plannerPage.setLocationForSky')}
                </div>
              )}
              {site && (
                <p className={`mt-1.5 min-h-[2.5em] text-center text-[0.6875rem] leading-normal ${muted}`}>
                  {scrubTime
                    ? tPlanner('plannerPage.skyShownAt', { time: formatHm(skyTime, site.timeZone) })
                    : tPlanner('plannerPage.skyShownAtHighest', { time: formatHm(skyTime, site.timeZone) })}
                </p>
              )}
            </div>
          </div>
        </div>

        {imaging && <div className={`shrink-0 border-t p-5 pt-3 ${borderColor}`}>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => imaging.start(null)} disabled={imaging.busy || imaging.blockedReason !== null} className={filled}>
              {imaging.busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
              {m('imageNow')}
            </button>
            {FRAMING_MOSAIC_ENABLED && (
              <Tip text={tCatalogs('catalogObjectModal.framingButtonTitle')} describe={false} className="inline-flex">
                <button type="button" onClick={() => setFramingOpen(true)} className={outline}>
                <Frame className="h-4 w-4 text-slate-500" aria-hidden="true" />
                {tCatalogs('catalogObjectModal.framingButton')}
                </button>
              </Tip>
            )}
          </div>
          {imaging.blockedReason && <p className={`mt-2 text-xs ${muted}`}>{imaging.blockedReason}</p>}
          {imaging.error && <p role="alert" className="mt-2 text-sm text-red-500">{imaging.error}</p>}
        </div>}
      </Modal>
      {/* The shared Modal sits at z-90 on the page body; the Framing window is z-50 inside its own layer, so it needs one above. */}
      {framingOpen && imaging && createPortal(
        <div className="relative z-[100]">
        <FramingModal
          catalogId={target.id}
          objectName={title}
          isDark={isDark}
          onClose={() => setFramingOpen(false)}
          seestarImaging={{
            busy: imaging.busy || imaging.blockedReason !== null,
            error: imaging.error ?? imaging.blockedReason,
            view: site ? { raHours: target.ra, decDeg: target.dec, lat: site.lat, lon: site.lon } : null,
            onImage: mosaic => imaging.start(mosaic),
          }}
        />
        </div>,
        document.body,
      )}
    </>
  );
}
