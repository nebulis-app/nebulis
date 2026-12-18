/**
 * Sky 2 (trial): the sky map's Stellarium mode. Stellarium's own sky (the locally served copy, framed and sandboxed,
 * with its interface hidden by `embed.html`'s bridge) fills the stage, and the sky map's panels drive it: the time
 * scrubber, the status filters, the selection, the camera frame and the layers. The bridge marks the user's objects
 * on the sky and tells this component what was clicked.
 *
 * The frame is `sandbox="allow-scripts"` with no same-origin, so Stellarium's code cannot read the app's storage; the
 * messages carry only what the sky map already shows.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { SkyDomeObject, SkyDomeStatus } from '../../lib/api/catalog';

export interface StellariumLayers {
  constellations: boolean;
  art: boolean;
  atmosphere: boolean;
  landscape: boolean;
  azGrid: boolean;
  eqGrid: boolean;
  dsos: boolean;
  milkyway: boolean;
  dss: boolean;
}

/** What Stellarium says about an object clicked in its own sky (a star, a planet, a galaxy it knows). */
export interface StellariumSelection {
  name: string | null;
  names: string[];
  type: string | null;
  /** J2000: RA in hours, Dec in degrees. */
  ra: number | null;
  dec: number | null;
  alt: number | null;
  az: number | null;
  vmag: number | null;
}

/** Ask the sky to turn to a target and follow it as time moves; `key` makes the same target a new request. */
export interface StellariumCenterRequest {
  ra: number;
  dec: number;
  fovDeg: number;
  key: number;
}

/** The frame the embed draws at the middle of the view (scripts/stellarium-embed.js rigTiles). */
export interface StellariumRig {
  widthDeg: number;
  heightDeg: number;
  /** The frame's top edge, degrees from north through east. */
  rotationDeg: number;
  cols: number;
  rows: number;
  overlap: number;
}

interface Props {
  lat: number;
  lon: number;
  objects: readonly SkyDomeObject[];
  filter: Record<SkyDomeStatus, boolean>;
  selectedId: string | null;
  time: Date;
  /** The camera frame (or mosaic) on the selected target, each tile four corners in RA hours / Dec degrees. */
  tiles: { ra: number; dec: number }[][] | null;
  /** A telescope frame held at the middle of the view while the sky moves under it (the page's Telescope button). */
  rig: StellariumRig | null;
  layers: StellariumLayers;
  isNight: boolean;
  palette: { imaged: string; wishlist: string; catalog: string; frame: string };
  centerRequest: StellariumCenterRequest | null;
  resetKey: number;
  /** Raised to clear Stellarium's own selection (its marker on the sky). */
  deselectKey: number;
  /** Raised to ask for a picture of the sky as shown, marks included; it comes back through `onSnapshot`. */
  snapshotKey: number;
  ariaLabel: string;
  onPick: (id: string) => void;
  onEngineSelect: (selection: StellariumSelection | null) => void;
  onSnapshot: (png: Blob | null) => void;
}

export function StellariumSky({
  lat, lon, objects, filter, selectedId, time, tiles, rig, layers, isNight, palette, centerRequest, resetKey, deselectKey, snapshotKey, ariaLabel, onPick, onEngineSelect, onSnapshot,
}: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  // The site is in the URL (the geolocation stub answers from it), so a new site loads the sky again, and the sky is
  // ready only once the page loaded from this URL says so.
  const src = useMemo(() => `/stellarium/embed.html?lat=${lat.toFixed(5)}&lng=${lon.toFixed(5)}`, [lat, lon]);
  const srcRef = useRef(src);
  const [readySrc, setReadySrc] = useState<string | null>(null);
  const ready = readySrc === src;

  const post = (message: unknown) => frame.current?.contentWindow?.postMessage(message, '*');

  const pickRef = useRef(onPick);
  const selectRef = useRef(onEngineSelect);
  const snapshotRef = useRef(onSnapshot);
  useEffect(() => {
    pickRef.current = onPick;
    selectRef.current = onEngineSelect;
    snapshotRef.current = onSnapshot;
    srcRef.current = src;
  });

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // The frame is sandboxed into an opaque origin; its window is the check.
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const data = event.data as { type?: string; id?: unknown; selection?: StellariumSelection | null; blob?: unknown };
      if (data?.type === 'n2-ready') setReadySrc(srcRef.current);
      else if (data?.type === 'n2-pick' && typeof data.id === 'string') pickRef.current(data.id);
      else if (data?.type === 'n2-engine-select') selectRef.current(data.selection ?? null);
      // The picture is made in the frame: the page cannot read a sandboxed frame's canvas.
      else if (data?.type === 'n2-snapshot') snapshotRef.current(data.blob instanceof Blob ? data.blob : null);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const wire = useMemo(() => objects.map(o => ({ id: o.id, name: o.name, status: o.status, ra: o.ra, dec: o.dec })), [objects]);
  useEffect(() => {
    if (ready) post({ type: 'n2-objects', objects: wire });
  }, [ready, wire]);

  const timeMs = time.getTime();
  useEffect(() => {
    if (!ready) return;
    post({
      type: 'n2-view',
      view: { utc: timeMs, filter, selectedId, tiles, rig, layers, night: isNight, palette, labels: true },
    });
  }, [ready, timeMs, filter, selectedId, tiles, rig, layers, isNight, palette]);

  useEffect(() => {
    if (ready && centerRequest) post({ type: 'n2-center', ra: centerRequest.ra, dec: centerRequest.dec, fovDeg: centerRequest.fovDeg });
  }, [ready, centerRequest]);

  useEffect(() => {
    if (ready && resetKey > 0) post({ type: 'n2-reset' });
  }, [ready, resetKey]);

  useEffect(() => {
    if (ready && deselectKey > 0) post({ type: 'n2-deselect' });
  }, [ready, deselectKey]);

  useEffect(() => {
    if (ready && snapshotKey > 0) post({ type: 'n2-snapshot', id: snapshotKey });
  }, [ready, snapshotKey]);

  return (
    <iframe
      ref={frame}
      src={src}
      title={ariaLabel}
      sandbox="allow-scripts"
      className={`absolute inset-0 h-full w-full border-0 bg-black transition-opacity duration-500 ${ready ? 'opacity-100' : 'opacity-0'}`}
      data-stellarium-sky
    />
  );
}
