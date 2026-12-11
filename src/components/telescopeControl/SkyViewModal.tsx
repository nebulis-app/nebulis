/**
 * A pinned, locally served copy of Stellarium Web in the sky panel. Because the page is served from our own origin,
 * the webUI can read the engine's center and selection and turn them into a target — no copy/paste and no injection.
 * For a production build the page belongs on its own origin with a small bridge, so third-party code cannot read the
 * app's storage; this copy is the spike for that.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Crosshair, ExternalLink, Globe2, X } from 'lucide-react';
import { altAz, raDec } from '../../lib/altaz';
import { precessFromJ2000, precessToJ2000 } from '../../lib/precession';
import { skyViewMoment } from '../../lib/skyViewTime';
import { formatDecDms, formatRaHms } from '../../lib/seestarCoords';
import type { GoToTarget } from './MountPanel';
import { isSolarBodyId, type SolarBodyId } from '../../lib/api/seestarControl';
import { Tip } from '../ui/Tip';

interface SkySite {
  name?: string;
  latitude: number;
  longitude: number;
  timezone?: string | null;
}

/** The telescope's pointing and imaging field, snapshotted when the sky view opens. */
export interface SkyScope {
  ra: number;
  dec: number;
  fovW: number;
  fovH: number;
  /** True when the camera's sensor is mounted portrait (the Seestar's native orientation). */
  portrait?: boolean;
}

interface SkyReading {
  az: number;
  alt: number;
  ra: number;
  dec: number;
  fov: number;
}

/** The object picked in the sky page: its name, its own J2000 position (null when the page could not read it) and Stellarium's type code. */
interface SkySelection {
  name: string;
  ra: number | null;
  dec: number | null;
  type: string | null;
}

/** The Moon or a planet picked from the sky page's search, at its J2000 position (RA in hours). */
interface SolarPick { body: SolarBodyId; ra: number; dec: number }

/** A frame this close to the picked body, in degrees, is still aimed at it. */
const SAME_BODY_DEG = 0.5;

/** "jupiter" to "Jupiter", the name the aim form shows for a body. */
const bodyName = (body: SolarBodyId) => body.charAt(0).toUpperCase() + body.slice(1);

/** Degrees between two positions near each other (RA in hours). */
const separationDeg = (a: { ra: number; dec: number }, b: { ra: number; dec: number }) => {
  const dRa = (((a.ra - b.ra) % 24 + 36) % 24 - 12) * 15 * Math.cos((a.dec * Math.PI) / 180);
  return Math.hypot(dRa, a.dec - b.dec);
};

interface Props {
  isDark: boolean;
  site: SkySite | null;
  target: GoToTarget | null;
  /** Where the telescope is pointing and how wide its camera sees, or null when it is not connected. */
  scope: SkyScope | null;
  onClose: () => void;
  /** Fills the aim form with the frame the person drew (or the middle of the view when there is no frame). It never moves the telescope. */
  onUseTarget: (target: GoToTarget) => void;
}

export function SkyViewModal({ isDark, site, target, scope, onClose, onUseTarget }: Props) {
  const { t } = useTranslation('settings');
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [center, setCenter] = useState<SkyReading | null>(null);
  const [field, setField] = useState<{ ra: number; dec: number } | null>(null);
  const [selection, setSelection] = useState<SkySelection | null>(null);
  const [solarPick, setSolarPick] = useState<SolarPick | null>(null);
  // The page is a snapshot: Stellarium keeps its own clock, so the URL decides the moment and place it opens at. During the day
  // it opens at tonight's dark instead, or a daytime view would show a blue sky.
  // Primitive dependencies only: the parent may hand a fresh `site` object on every status poll, and depending on its
  // identity would reload the iframe (and its location prompt) every few seconds.
  const latitude = site?.latitude ?? 0;
  const longitude = site?.longitude ?? 0;
  const targetRa = target?.ra;
  const targetDec = target?.dec;
  const hasSite = site !== null;
  const now = useMemo(() => (hasSite ? skyViewMoment(new Date(), latitude, longitude) : new Date()), [hasSite, latitude, longitude]);
  // The mount's J2000 position at the view's time, and its field; the URL opens there and the page draws that field.
  // The mount and the target are J2000; altAz works in the epoch of date, so precess once here.
  const scopePointing = useMemo(() => {
    if (!scope) return null;
    const ofDate = precessFromJ2000({ ra: scope.ra, dec: scope.dec }, now);
    return altAz(ofDate.ra, ofDate.dec, latitude, longitude, now);
  }, [scope, latitude, longitude, now]);
  const pointing = useMemo(() => {
    if (targetRa === undefined || targetDec === undefined) return null;
    const ofDate = precessFromJ2000({ ra: targetRa, dec: targetDec }, now);
    return altAz(ofDate.ra, ofDate.dec, latitude, longitude, now);
  }, [latitude, longitude, targetRa, targetDec, now]);
  const viewCenter = scopePointing ?? pointing;
  const url = useMemo(() => {
    const params = new URLSearchParams({
      lat: String(latitude),
      lng: String(longitude),
      elev: '0',
      date: now.toISOString(),
      fov: String(viewCenter ? 4 : 60),
    });
    if (viewCenter) {
      params.set('az', viewCenter.az.toFixed(4));
      params.set('alt', viewCenter.alt.toFixed(4));
    }
    if (scopePointing && scope) {
      params.set('scopeRa', scope.ra.toFixed(6));
      params.set('scopeDec', scope.dec.toFixed(6));
      params.set('scopeFovW', scope.fovW.toFixed(3));
      params.set('scopeFovH', scope.fovH.toFixed(3));
      params.set('scopePortrait', scope.portrait === true ? '1' : '0');
      params.set('showScopeFov', '1');
    }
    return `/stellarium/index.html?${params.toString()}`;
  }, [latitude, longitude, now, viewCenter, scopePointing, scope]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // The field overlay is same-origin and posts its J2000 center whenever the grip is dragged.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: unknown; body?: unknown; ra?: unknown; dec?: unknown };
      if (typeof data?.ra !== 'number' || typeof data.dec !== 'number') return;
      if (data.type === 'nebulis-sky-pick' && isSolarBodyId(data.body)) setSolarPick({ body: data.body, ra: data.ra, dec: data.dec });
      if (data.type !== 'nebulis-sky-field') return;
      setField({ ra: data.ra, dec: data.dec });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // The sky page posts its center and selection over postMessage; reading another document directly coupled the panel to the
  // same-origin copy. The source is checked, which is the strongest check a sandboxed/opaque frame allows.
  useEffect(() => {
    if (!site) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const data = event.data as { type?: unknown; utc?: unknown; az?: unknown; alt?: unknown; fov?: unknown };
      if (data?.type !== 'nebulis-sky-state') return;
      if (typeof data.utc !== 'number' || typeof data.az !== 'number' || typeof data.alt !== 'number' || typeof data.fov !== 'number') return;
      const date = new Date((data.utc - 40587) * 86400 * 1000);
      const eq = precessToJ2000(raDec(data.alt, data.az, latitude, longitude, date), date);
      setCenter({ az: data.az, alt: data.alt, ra: eq.ra, dec: eq.dec, fov: data.fov });
      const picked = data as { selected?: unknown; selectedRa?: unknown; selectedDec?: unknown; selectedType?: unknown };
      const name = typeof picked.selected === 'string' ? picked.selected.trim() : '';
      const next: SkySelection | null = name ? {
        name,
        ra: typeof picked.selectedRa === 'number' && Number.isFinite(picked.selectedRa) ? picked.selectedRa : null,
        dec: typeof picked.selectedDec === 'number' && Number.isFinite(picked.selectedDec) ? picked.selectedDec : null,
        type: typeof picked.selectedType === 'string' ? picked.selectedType : null,
      } : null;
      // The page posts about once a second: only replace the state when the pick changed, or the footer re-renders for nothing.
      setSelection(previous => previous?.name === next?.name && previous?.ra === next?.ra && previous?.dec === next?.dec ? previous : next);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [latitude, longitude, site]);

  /** The frame the person drew is the target. With no frame (no telescope field on screen) it is the middle of the view. */
  const aim = field ?? (center ? { ra: center.ra, dec: center.dec } : null);
  const goTo = () => {
    if (!aim) return;
    if (solarPick && separationDeg(aim, solarPick) < SAME_BODY_DEG) onUseTarget({ ra: aim.ra, dec: aim.dec, name: bodyName(solarPick.body), solarBody: solarPick.body });
    else onUseTarget({ ra: aim.ra, dec: aim.dec, name: null });
  };

  /**
   * The picked object goes to the aim form at its own position. The catalog is only asked what type it is (`chooseTarget` does that by
   * position), so an object the catalog does not list (a quasar, a star) still becomes a target instead of an error.
   */
  const useSelection = () => {
    if (!selection || selection.ra === null || selection.dec === null) return;
    const body = selection.name.toLowerCase();
    onUseTarget({ ra: selection.ra, dec: selection.dec, name: selection.name, ...(isSolarBodyId(body) ? { solarBody: body } : {}) });
  };
  const canUseSelection = selection !== null && selection.ra !== null && selection.dec !== null;

  /** Asks the overlay to put the drawn field at the middle of the view. It changes the drawing only, never the telescope. */
  const centerField = () => {
    // The frame is sandboxed into an opaque origin, so its origin cannot be named as a postMessage target; the frame checks the
    // sender is its parent.
    frame.current?.contentWindow?.postMessage({ type: 'nebulis-sky-center-field' }, '*');
  };

  const surface = isDark ? 'bg-slate-950 text-slate-100 ring-white/10' : 'bg-white text-slate-900 ring-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const clock = now.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const readout = center
    ? `${formatRaHms(center.ra)}  ${formatDecDms(center.dec)}  ·  az ${Math.round(center.az)}° alt ${Math.round(center.alt)}°`
    : t('telescopeControl.sky.reading');

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-2 sm:p-5" role="dialog" aria-modal="true" aria-label={t('telescopeControl.sky.title')}>
      <div className={`flex h-full w-full max-w-7xl flex-col overflow-hidden rounded-2xl ring-1 ${surface}`}>
        <div className={`flex flex-wrap items-center gap-3 border-b px-4 py-3 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
          <Globe2 className="h-5 w-5 text-accent-400" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold">{t('telescopeControl.sky.title')}</h2>
            <p className={`truncate text-xs ${muted}`}>
              {site?.name ?? t('telescopeControl.sky.noSite')} · {clock}
              {scopePointing
                ? ` · ${t('telescopeControl.sky.atTelescope')}`
                : target?.name ? ` · ${t('telescopeControl.sky.centeredOn', { name: target.name })}` : ''}
            </p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-100'}`}
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              {t('telescopeControl.sky.openInBrowser')}
            </a>
            <button
              type="button"
              onClick={onClose}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-100'}`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              {t('telescopeControl.sky.close')}
            </button>
          </div>
        </div>
        {site ? (
          <iframe
            ref={frame}
            src={url}
            title={t('telescopeControl.sky.frameTitle')}
            className="min-h-0 w-full flex-1 border-0 bg-black"
            allow="fullscreen"
            referrerPolicy="no-referrer"
            // No allow-same-origin: the vendored bundle gets an opaque origin and cannot read the app's storage or token.
            sandbox="allow-scripts"
          />
        ) : (
          <div className={`flex flex-1 items-center justify-center p-8 text-sm ${muted}`}>{t('telescopeControl.sky.noSite')}</div>
        )}
        <div className={`flex flex-wrap items-center gap-2 border-t px-4 py-2.5 ${isDark ? 'border-white/10' : 'border-slate-200'}`}>
          <p className={`min-w-0 flex-1 text-xs ${muted}`}>
            {selection && (
              <span className="mr-2 font-medium">{t('telescopeControl.sky.selected', { name: selection.name })} · </span>
            )}
            {field
              ? `${t('telescopeControl.sky.field')} ${formatRaHms(field.ra)} ${formatDecDms(field.dec)} · ${t('telescopeControl.sky.view')} ${readout}`
              : readout}
          </p>
          {scope && (
            <Tip text={t('telescopeControl.sky.centerFrameHint')} className="inline-flex">
              <button
                type="button"
                onClick={centerField}
                disabled={!center}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${isDark ? 'border-slate-700 text-slate-200 hover:bg-slate-800' : 'border-slate-200 text-slate-700 hover:bg-slate-100'}`}
              >
                <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
                {t('telescopeControl.sky.centerFrame')}
              </button>
            </Tip>
          )}
          {selection && (
            <Tip text={canUseSelection ? t('telescopeControl.sky.useObjectHint', { name: selection.name }) : t('telescopeControl.sky.useObjectNoPosition')} className="inline-flex">
              <button
                type="button"
                onClick={useSelection}
                disabled={!canUseSelection}
                className="rounded-lg bg-accent-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-accent-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t('telescopeControl.sky.useObject', { name: selection.name })}
              </button>
            </Tip>
          )}
          <Tip text={t('telescopeControl.sky.goToHint')} className="inline-flex">
            <button
              type="button"
              onClick={goTo}
              disabled={!aim}
              className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${selection ? (isDark ? 'border border-slate-700 text-slate-200 hover:bg-slate-800' : 'border border-slate-200 text-slate-700 hover:bg-slate-100') : 'bg-accent-500 text-slate-950 hover:bg-accent-400'}`}
            >
              {t('telescopeControl.sky.goTo')}
            </button>
          </Tip>
        </div>
        <p className={`border-t px-4 py-2.5 text-xs ${isDark ? 'border-white/10' : 'border-slate-200'} ${muted}`}>
          {t('telescopeControl.sky.hint')}
        </p>
      </div>
    </div>
  );
}
