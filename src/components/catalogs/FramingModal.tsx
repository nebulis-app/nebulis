/**
 * Framing & mosaic planner.
 *
 * Draws the telescope's sensor rectangle (and an optional mosaic grid) over the
 * object's catalog sky image so the user can answer "will this fit, and how
 * should I rotate it" before going out. The image is a DSS2 cutout centered on
 * the object; its angular width equals the requested `fov` (degrees), which
 * gives an exact degrees-per-unit scale for the SVG overlay.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Tip } from '../ui/Tip';
import { useQuery } from '@tanstack/react-query';
import { X, RotateCw, Plus, Minus, Crosshair, Check, Save, BookmarkPlus, Bookmark, Trash2, Camera, Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { listTelescopes } from '../../lib/api/telescopes';
import { parallacticAngleDeg } from '../../lib/altaz';
import { getCatalogEntry } from '../../lib/api/catalog';
import { FitBadge } from '../FitBadge';
import { BodyScrollLock } from '../ui/BodyScrollLock';
import { MOSAIC_SCALE_MAX, MOSAIC_SCALE_MIN, MOSAIC_SCALE_STEP, formatMosaicScale, mosaicScaleOf, scaledFieldDeg, snapMosaicScale } from '../../lib/seestarMosaic';
import {
  FOV_PROFILES,
  objectExtentArcmin,
  mosaicCoverageDeg,
  autoMosaicForObject,
  classifyFit,
  fitDisplayStrings,
  formatFovDeg,
  readFovSetup,
  writeFovSetup,
  resolveFov,
  telescopeProfileOptionId,
  CUSTOM_FOV_PROFILE_ID,
  TELESCOPE_PROFILE_PREFIX,
  readSavedCustomRigs,
  saveCustomRig,
  updateCustomRig,
  deleteCustomRig,
  customRigOptionId,
  CUSTOM_RIG_PREFIX,
  type CustomOptics,
  type FovSetup,
  type SavedCustomRig,
} from '../../lib/telescopeFov';
import { Select } from '../ui/Select';
import { ConfirmModal } from '../ConfirmModal';

interface FramingModalProps {
  catalogId: string;
  objectName: string;
  isDark: boolean;
  onClose: () => void;
  /** When set, the modal offers a "save framing" action that hands the
   *  serialized mosaic back via `onSaveFraming` so the caller can attach it
   *  to that specific scheduled planner block. Omitted (or no `onSaveFraming`)
   *  means "just previewing" — e.g. from Object/Observation Detail, where
   *  there is no planner session to save into. */
  savedFraming?: string | null;
  onSaveFraming?: (framingSetupJson: string) => void;
  /** Set from the Control page. The telescope is a Seestar there, so only its native mosaic (1.0× to 2.0×) is offered and the footer
   *  gets an Image now button that starts a run with the chosen scale and rotation. A scale of null means a single frame. */
  seestarImaging?: {
    busy: boolean;
    error: string | null;
    /** Where the object is and where you are. With it the sky can be shown as it sits overhead now, the way the Seestar app shows it. */
    view?: { raHours: number; decDeg: number; lat: number; lon: number } | null;
    /** `angle` is the frame's clockwise turn on the screen; `starMapAngle` is how far the sky picture is turned clockwise (0 for north up). */
    onImage: (mosaic: { scale: number; angle: number; starMapAngle: number } | null) => void;
  };
}

/** The subset of the modal's state that gets saved to a planner session:
 *  the mosaic grid + rotation the user built, not the telescope pick (which
 *  is already a global preference persisted separately, see FovSetup). */
interface SavedMosaicFraming {
  cols: number;
  rows: number;
  overlap: number;
  rotationDeg: number;
  /** Set when the block should go to the telescope as its native mosaic, 1.1 to 2.0 in steps of 0.1. */
  nativeScale?: number;
}

function parseSavedFraming(json: string | null | undefined): SavedMosaicFraming | null {
  if (!json) return null;
  try {
    const parsed: unknown = JSON.parse(json);
    if (
      typeof parsed === 'object' && parsed !== null
      && 'cols' in parsed && 'rows' in parsed && 'overlap' in parsed && 'rotationDeg' in parsed
      && typeof parsed.cols === 'number' && typeof parsed.rows === 'number'
      && typeof parsed.overlap === 'number' && typeof parsed.rotationDeg === 'number'
    ) {
      const nativeScale = 'nativeScale' in parsed ? mosaicScaleOf(parsed.nativeScale) ?? undefined : undefined;
      return { cols: parsed.cols, rows: parsed.rows, overlap: parsed.overlap, rotationDeg: parsed.rotationDeg, nativeScale };
    }
  } catch {
    /* malformed/legacy data — fall back to defaults */
  }
  return null;
}

const CUSTOM_ID = CUSTOM_FOV_PROFILE_ID;
const OVERLAP_OPTIONS = [0, 0.1, 0.15, 0.2];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Coarse FOV buckets, matching the server's bucketCutoutFov so a given zoom
// level reuses one cached cutout and the overlay scale stays in lock-step with
// the image the server actually returns.
function bucketFov(fovDeg: number): number {
  const f = clamp(fovDeg, 0.1, 20);
  if (f < 2) return Math.round(f * 10) / 10;
  if (f < 6) return Math.round(f * 2) / 2;
  return Math.round(f);
}

export function FramingModal({ catalogId, objectName, isDark, onClose, savedFraming, onSaveFraming, seestarImaging }: FramingModalProps) {
  const { t } = useTranslation('catalogs');
  // Parsed once on open; a later save doesn't need to re-derive this.
  const [initialSaved] = useState(() => parseSavedFraming(savedFraming));
  // Fetch the object's angular size ourselves so both the object page and the
  // observation page only have to hand us a catalog id.
  const { data: catalogEntry } = useQuery({
    queryKey: ['catalog', catalogId],
    queryFn: () => getCatalogEntry(catalogId),
    enabled: !!catalogId,
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const majorAxisArcmin = catalogEntry?.majorAxisArcmin ?? null;
  const minorAxisArcmin = catalogEntry?.minorAxisArcmin ?? null;
  const sizeStr = catalogEntry?.size ?? null;

  // Saved framing setup (telescope pick + custom optics), persisted to
  // localStorage on every change so it sticks across sessions and is what
  // the Planner list's and Catalogs board's fit badges read too — see
  // useResolvedFov.ts. A null `profileId` means "follow whichever telescope
  // is configured under Settings → Telescopes" until the user picks one here.
  const [setup, setSetup] = useState<FovSetup>(readFovSetup);
  const [rotationDeg, setRotationDeg] = useState(initialSaved?.rotationDeg ?? 0);
  const [cols, setCols] = useState(initialSaved?.cols ?? 1);
  const [rows, setRows] = useState(initialSaved?.rows ?? 1);
  const [overlap, setOverlap] = useState(initialSaved?.overlap ?? 0.1);
  const [nativeScale, setNativeScale] = useState(initialSaved?.nativeScale ?? MOSAIC_SCALE_MIN);
  const [erroredSrc, setErroredSrc] = useState<string | null>(null);
  // The sky picture comes from a survey server and can take a few seconds, so say so until it has loaded.
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  // The sky as it sits overhead now, and a zoom to see the object's own orientation. Both are for the Control page, where the angle
  // is set against what the Seestar app shows. Elsewhere the picture stays north up at the fitted size.
  const skyView = seestarImaging?.view ?? null;
  const [skyAsItSits, setSkyAsItSits] = useState(true);
  const [openedAt] = useState(() => new Date());
  const skyTurn = useMemo(
    () => (skyView && skyAsItSits ? Math.round(parallacticAngleDeg(skyView.raHours, skyView.decDeg, skyView.lat, skyView.lon, openedAt)) : 0),
    [skyView, skyAsItSits, openedAt],
  );
  const [zoom, setZoom] = useState(1);
  const savedFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (savedFlashTimer.current) clearTimeout(savedFlashTimer.current); }, []);

  const handleSaveFraming = () => {
    if (!onSaveFraming) return;
    onSaveFraming(JSON.stringify({
      cols, rows, overlap, rotationDeg,
      ...(nativeScale > MOSAIC_SCALE_MIN ? { nativeScale } : {}),
    } satisfies SavedMosaicFraming));
    setJustSaved(true);
    if (savedFlashTimer.current) clearTimeout(savedFlashTimer.current);
    savedFlashTimer.current = setTimeout(() => setJustSaved(false), 2000);
  };

  // Default the model to the user's active telescope until they change it.
  const { data: telescopes } = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });

  // Named custom-optics presets ("save this rig and reuse it later"),
  // localStorage-backed like the rest of FovSetup — see telescopeFov.ts.
  const [savedRigs, setSavedRigs] = useState<SavedCustomRig[]>(readSavedCustomRigs);
  const [rigToDelete, setRigToDelete] = useState<SavedCustomRig | null>(null);
  const [namingRig, setNamingRig] = useState(false);
  const [rigNameDraft, setRigNameDraft] = useState('');
  const [rigFlash, setRigFlash] = useState<'saved' | 'updated' | null>(null);
  const rigFlashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (rigFlashTimer.current) clearTimeout(rigFlashTimer.current); }, []);

  const flashRig = (kind: 'saved' | 'updated') => {
    setRigFlash(kind);
    if (rigFlashTimer.current) clearTimeout(rigFlashTimer.current);
    rigFlashTimer.current = setTimeout(() => setRigFlash(null), 2000);
  };

  const setProfileId = (id: string) => {
    setSetup(prev => {
      // Picking a saved rig also loads its stored optics, so the custom
      // fields (and the FOV math, which always reads setup.custom for both
      // the ad-hoc Custom entry and any named preset) reflect it immediately.
      const rig = id.startsWith(CUSTOM_RIG_PREFIX) ? savedRigs.find(r => r.id === id.slice(CUSTOM_RIG_PREFIX.length)) : undefined;
      const next = { ...prev, profileId: id, custom: rig ? rig.optics : prev.custom };
      writeFovSetup(next);
      return next;
    });
  };
  const updateCustom = (patch: Partial<CustomOptics>) => {
    setSetup(prev => {
      const next = { ...prev, custom: { ...prev.custom, ...patch } };
      writeFovSetup(next);
      return next;
    });
  };

  const currentRigId = setup.profileId?.startsWith(CUSTOM_RIG_PREFIX) ? setup.profileId.slice(CUSTOM_RIG_PREFIX.length) : null;
  const currentRig = currentRigId ? savedRigs.find(r => r.id === currentRigId) ?? null : null;

  const startNamingRig = () => {
    setRigNameDraft('');
    setNamingRig(true);
  };
  const cancelNamingRig = () => {
    setNamingRig(false);
    setRigNameDraft('');
  };
  const confirmSaveRigAs = () => {
    const name = rigNameDraft.trim();
    if (!name) return;
    const rig = saveCustomRig(name, setup.custom);
    setSavedRigs(prev => [...prev, rig]);
    setProfileId(customRigOptionId(rig.id));
    setNamingRig(false);
    setRigNameDraft('');
    flashRig('saved');
  };
  const handleUpdateCurrentRig = () => {
    if (!currentRig) return;
    updateCustomRig(currentRig.id, setup.custom);
    setSavedRigs(prev => prev.map(r => (r.id === currentRig.id ? { ...r, optics: setup.custom } : r)));
    flashRig('updated');
  };
  const handleDeleteCurrentRig = () => {
    if (!currentRig) return;
    setRigToDelete(currentRig);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const fov = useMemo(() => resolveFov(setup, telescopes), [setup, telescopes]);
  const profileId = fov.profileId;
  const activeTelescopes = useMemo(() => (telescopes ?? []).filter(tel => !tel.archivedAt), [telescopes]);

  // When the current pick is a registered telescope with no known FOV and no
  // optical configuration saved for it, the frame shown is a generic
  // stand-in, not this rig's actual field — flag that so the user knows to
  // go fill it in rather than assuming the rectangle on screen is accurate.
  const selectedTelescope = useMemo(() => {
    if (!profileId.startsWith(TELESCOPE_PROFILE_PREFIX)) return null;
    const rest = profileId.slice(TELESCOPE_PROFILE_PREFIX.length);
    const telescopeId = rest.includes(':') ? rest.slice(0, rest.indexOf(':')) : rest;
    return activeTelescopes.find(tel => tel.id === telescopeId) ?? null;
  }, [profileId, activeTelescopes]);
  const selectedTelescopeNeedsOptics = !!selectedTelescope
    && (selectedTelescope.kind === 'other' || selectedTelescope.kind === 'asiair')
    && selectedTelescope.opticalConfigs.length === 0;

  const object = useMemo(() => objectExtentArcmin(sizeStr, majorAxisArcmin, minorAxisArcmin), [sizeStr, majorAxisArcmin, minorAxisArcmin]);
  // A native mosaic is drawn as the grid that covers the same area, so the preview and the telescope agree on the size.
  const isNative = nativeScale > MOSAIC_SCALE_MIN;
  // The Seestar app shows a native mosaic as one larger frame, the field times the scale. Its panel layout is the telescope's own, so
  // it is not drawn: a made-up grid showed overlap the app does not.
  const frame = useMemo(() => (isNative ? scaledFieldDeg(fov, nativeScale) : fov), [fov, isNative, nativeScale]);
  const gridCols = isNative ? 1 : cols;
  const gridRows = isNative ? 1 : rows;
  const coverage = useMemo(
    () => (isNative
      ? { coverageWidthDeg: frame.widthDeg, coverageHeightDeg: frame.heightDeg }
      : mosaicCoverageDeg(fov, cols, rows, overlap)),
    [fov, frame, isNative, cols, rows, overlap],
  );
  const fit = useMemo(() => classifyFit(frame, object), [frame, object]);
  const fitStrings = useMemo(() => (fit ? fitDisplayStrings(fit, t) : null), [fit, t]);

  // Atlas view: fetch a SQUARE DSS cutout spanning exactly viewDeg° centered on
  // the object (the /sky endpoint), so the sky fills the background. The view is
  // AUTO-FRAMED to the footprint (mosaic coverage or object, whichever is
  // larger) plus a fixed margin — no free zoom. A telescope FOV is a fixed
  // angular size, so zooming would only resize the box against the sky, which
  // reads as wrong. The box now changes size only when the scope or mosaic does.
  const viewDeg = useMemo(() => {
    const objMaxDeg = object ? Math.max(object.widthArcmin, object.heightArcmin) / 60 : 0;
    const footprint = Math.max(coverage.coverageWidthDeg, coverage.coverageHeightDeg, objMaxDeg, 0.2);
    return bucketFov((footprint * 1.3) / zoom);
  }, [coverage, object, zoom]);

  // A turned square leaves its corners empty, so a turned picture is fetched wider and enlarged to fill the same view.
  const turnRad = (Math.abs(skyTurn) * Math.PI) / 180;
  const imgFov = skyTurn === 0 ? viewDeg : bucketFov(viewDeg * (Math.abs(Math.cos(turnRad)) + Math.abs(Math.sin(turnRad))));
  const imgScale = imgFov / viewDeg;
  const imgSrc = `/api/catalog/${encodeURIComponent(catalogId)}/sky?fov=${imgFov}&size=800`;
  const imgError = erroredSrc === imgSrc;
  const imgLoading = !imgError && loadedSrc !== imgSrc;

  // Tile centers in degrees, relative to the object at frame center.
  const tiles = useMemo(() => {
    const stepXDeg = fov.widthDeg * (1 - overlap);
    const stepYDeg = fov.heightDeg * (1 - overlap);
    const out: { cxDeg: number; cyDeg: number }[] = [];
    for (let i = 0; i < gridCols; i++) {
      for (let j = 0; j < gridRows; j++) {
        out.push({
          cxDeg: (i - (gridCols - 1) / 2) * stepXDeg,
          cyDeg: (j - (gridRows - 1) / 2) * stepYDeg,
        });
      }
    }
    return out;
  }, [fov, gridCols, gridRows, overlap]);

  // Convert degrees → SVG view units (viewBox is 0..100, spanning viewDeg°).
  const toU = (deg: number) => (deg / viewDeg) * 100;
  const tileWU = toU(frame.widthDeg);
  const tileHU = toU(frame.heightDeg);

  const accent = '#f59e0b';
  const tileCount = gridCols * gridRows;

  const autoFit = () => {
    if (!object) return;
    const { cols: c, rows: r } = autoMosaicForObject(fov, object, overlap);
    setCols(c); setRows(r);
  };

  // Drag anywhere on the picture to turn the frame, like a dial: it follows the pointer's angle around the middle, clockwise positive.
  const svgRef = useRef<SVGSVGElement>(null);
  const turnStart = useRef<{ pointer: number; frame: number } | null>(null);
  const pointerAngle = (e: React.PointerEvent<SVGSVGElement>): number | null => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box) return null;
    return (Math.atan2(e.clientX - (box.left + box.width / 2), (box.top + box.height / 2) - e.clientY) * 180) / Math.PI;
  };
  const startTurn = (e: React.PointerEvent<SVGSVGElement>) => {
    const angle = pointerAngle(e);
    if (angle === null) return;
    turnStart.current = { pointer: angle, frame: rotationDeg };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveTurn = (e: React.PointerEvent<SVGSVGElement>) => {
    const start = turnStart.current;
    const angle = pointerAngle(e);
    if (!start || angle === null) return;
    // A frame looks the same turned 180 degrees, so the slider's 0 to 180 covers every direction.
    setRotationDeg((((Math.round(start.frame + angle - start.pointer) % 180) + 180) % 180));
  };
  const endTurn = () => { turnStart.current = null; };

  const stepper = (value: number, set: (n: number) => void, min: number, max: number, label: string) => (
    <div className="flex items-center justify-between gap-2">
      <span className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{label}</span>
      <div className="flex items-center gap-1.5">
        <button
          onClick={() => set(clamp(value - 1, min, max))}
          disabled={value <= min}
          className={`p-1 rounded-lg border transition disabled:opacity-40 ${isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-200 hover:bg-slate-100 text-slate-600'}`}
          aria-label={t('framingModal.decreaseLabel', { label })}
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <span className={`w-6 text-center text-sm font-medium tabular-nums ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{value}</span>
        <button
          onClick={() => set(clamp(value + 1, min, max))}
          disabled={value >= max}
          className={`p-1 rounded-lg border transition disabled:opacity-40 ${isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-200 hover:bg-slate-100 text-slate-600'}`}
          aria-label={t('framingModal.increaseLabel', { label })}
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  const panelText = isDark ? 'text-slate-300' : 'text-slate-600';
  const inputCls = `w-full text-sm px-2 py-1.5 rounded-lg border ${isDark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-700'}`;

  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4" onClick={onClose}>
      <BodyScrollLock />
      <div
        className={`relative rounded-3xl shadow-2xl max-w-4xl w-full max-h-[92vh] overflow-hidden flex flex-col ${isDark ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900'}`}
        onClick={e => e.stopPropagation()}
      >
        <div className={`flex items-center justify-between p-5 border-b ${isDark ? 'border-slate-700/40' : 'border-slate-200'}`}>
          <div>
            <h2 className="text-lg font-semibold">{t('framingModal.title')}</h2>
            <p className={`text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{objectName}</p>
          </div>
          <button onClick={onClose} className={`p-2 rounded-lg transition ${isDark ? 'hover:bg-white/10' : 'hover:bg-slate-100'}`} aria-label={t('framingModal.close')}>
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="overflow-auto p-5 grid grid-cols-1 md:grid-cols-[1fr_260px] gap-5">
          {/* Preview */}
          <div>
            <div className={`relative aspect-square w-full rounded-xl overflow-hidden ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`}>
              {/* DSS sky cutout spanning viewDeg°, centered on the object, so
                  the sky fills the whole preview like an atlas. */}
              {!imgError ? (
                <img
                  src={imgSrc}
                  alt={t('framingModal.skyFieldAlt', { objectName })}
                  className="absolute inset-0 w-full h-full object-cover"
                  style={skyTurn === 0 ? undefined : { transform: `rotate(${skyTurn}deg) scale(${imgScale})` }}
                  onLoad={() => setLoadedSrc(imgSrc)}
                  onError={() => setErroredSrc(imgSrc)}
                />
              ) : (
                <div className={`absolute inset-0 flex items-center justify-center text-xs ${isDark ? 'text-slate-600' : 'text-slate-400'}`}>
                  {t('framingModal.skyImageUnavailable')}
                </div>
              )}

              {imgLoading && (
                <div role="status" className={`absolute inset-x-0 top-3 z-10 mx-auto flex w-fit items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium shadow ${isDark ? 'bg-slate-900/90 text-slate-200' : 'bg-white/90 text-slate-700'}`}>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  {t('framingModal.fetchingImage')}
                </div>
              )}

              <svg
                ref={svgRef}
                viewBox="0 0 100 100"
                className={`absolute inset-0 w-full h-full ${seestarImaging ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}
                preserveAspectRatio="none"
                onPointerDown={seestarImaging ? startTurn : undefined}
                onPointerMove={seestarImaging ? moveTurn : undefined}
                onPointerUp={seestarImaging ? endTurn : undefined}
                onPointerCancel={seestarImaging ? endTurn : undefined}
              >
                {/* Sensor rectangle(s), rotated as a group about the center */}
                <g transform={`rotate(${rotationDeg} 50 50)`}>
                  {tiles.map((tile, idx) => {
                    const cx = 50 + toU(tile.cxDeg);
                    const cy = 50 - toU(tile.cyDeg);
                    return (
                      <rect
                        key={idx}
                        x={cx - tileWU / 2}
                        y={cy - tileHU / 2}
                        width={tileWU}
                        height={tileHU}
                        fill="none"
                        stroke={accent}
                        strokeOpacity={0.9}
                        strokeWidth={0.5}
                        rx={0.6}
                      />
                    );
                  })}
                </g>
              </svg>
            </div>

            {/* Rotation under the image */}
            <div className="mt-3 flex items-center gap-3">
              <div className="flex items-center gap-2 flex-1">
                <RotateCw className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
                <input
                  type="range"
                  min={0}
                  max={180}
                  value={rotationDeg}
                  onChange={e => setRotationDeg(Number(e.target.value))}
                  className="flex-1 accent-accent-500"
                  aria-label={t('framingModal.frameRotation')}
                />
                <span className={`w-10 text-right text-xs tabular-nums ${panelText}`}>{rotationDeg}°</span>
                {rotationDeg !== 0 && (
                  <button onClick={() => setRotationDeg(0)} className={`text-xs px-1.5 py-0.5 rounded-lg ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}>{t('framingModal.reset')}</button>
                )}
              </div>
            </div>
            {seestarImaging && (
              <div className="mt-2 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {skyView ? (
                    <div role="group" aria-label={t('framingModal.skyOrientation')} className={`inline-flex overflow-hidden rounded-lg border text-xs ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                      {([true, false] as const).map(sits => (
                        <button
                          key={String(sits)}
                          type="button"
                          aria-pressed={skyAsItSits === sits}
                          onClick={() => setSkyAsItSits(sits)}
                          className={`px-2.5 py-1 font-medium transition ${skyAsItSits === sits
                            ? isDark ? 'bg-accent-500/15 text-accent-300' : 'bg-accent-50 text-accent-700'
                            : isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
                        >
                          {sits ? t('framingModal.skyAsItSits') : t('framingModal.northUp')}
                        </button>
                      ))}
                    </div>
                  ) : <span />}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setZoom(z => Math.max(1, z / 2))}
                      disabled={zoom <= 1}
                      aria-label={t('framingModal.zoomOut')}
                      className={`p-1 rounded-lg border transition disabled:opacity-40 ${isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-200 hover:bg-slate-100 text-slate-600'}`}
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className={`w-7 text-center text-xs tabular-nums ${panelText}`}>{zoom}×</span>
                    <button
                      type="button"
                      onClick={() => setZoom(z => Math.min(8, z * 2))}
                      disabled={zoom >= 8}
                      aria-label={t('framingModal.zoomIn')}
                      className={`p-1 rounded-lg border transition disabled:opacity-40 ${isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-200 hover:bg-slate-100 text-slate-600'}`}
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
                <p className={`text-[0.6875rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                  {skyView && skyAsItSits ? t('framingModal.dragHintSits') : t('framingModal.dragHint')}
                </p>
              </div>
            )}
          </div>

          {/* Controls */}
          <div className="space-y-4">
            <div>
              <label htmlFor="framing-modal-telescope" className={`text-xs font-medium block mb-1.5 ${panelText}`}>{t('framingModal.telescope')}</label>
              <Select id="framing-modal-telescope" value={profileId} onChange={e => setProfileId(e.target.value)} isDark={isDark}>
                {activeTelescopes.length > 0 && (
                  <optgroup label={t('framingModal.yourTelescopes')}>
                    {activeTelescopes.flatMap(tel => {
                      // A telescope with saved optical configs ("Native",
                      // "0.8x Reducer", ...) gets one option per config, so
                      // switching optical trains is a plain dropdown pick —
                      // a telescope with no configs at all just gets one
                      // option (falls back to a generic frame).
                      if ((tel.kind === 'other' || tel.kind === 'asiair') && tel.opticalConfigs.length > 0) {
                        return tel.opticalConfigs.map(cfg => (
                          <option key={cfg.id} value={telescopeProfileOptionId(tel.id, cfg.id)}>
                            {tel.name} — {cfg.name}
                          </option>
                        ));
                      }
                      return [
                        <option key={tel.id} value={telescopeProfileOptionId(tel.id)}>{tel.name}</option>,
                      ];
                    })}
                  </optgroup>
                )}
                <optgroup label={t('framingModal.builtInModels')}>
                  {FOV_PROFILES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                </optgroup>
                {savedRigs.length > 0 && (
                  <optgroup label={t('framingModal.savedRigs')}>
                    {savedRigs.map(rig => (
                      <option key={rig.id} value={customRigOptionId(rig.id)}>{rig.name}</option>
                    ))}
                  </optgroup>
                )}
                <option value={CUSTOM_ID}>{t('framingModal.customOption')}</option>
              </Select>
              {selectedTelescopeNeedsOptics && (
                <p className={`mt-1.5 text-[0.6875rem] ${isDark ? 'text-amber-400' : 'text-amber-600'}`}>
                  {t('framingModal.noOpticsWarning', { name: selectedTelescope.name })}
                </p>
              )}
            </div>

            {(profileId === CUSTOM_ID || profileId.startsWith(CUSTOM_RIG_PREFIX)) && (
              <div className="grid grid-cols-2 gap-2">
                <label className="col-span-2 text-[0.6875rem] font-semibold text-slate-500">{t('framingModal.opticsMm')}</label>
                <div>
                  <span className={`text-[0.6875rem] ${panelText}`}>{t('framingModal.focal')}</span>
                  <input aria-label={t('framingModal.focal')} type="number" min={1} value={setup.custom.focalMm} onChange={e => updateCustom({ focalMm: Number(e.target.value) })} className={inputCls} />
                </div>
                <div>
                  <span className={`text-[0.6875rem] ${panelText}`}>{t('framingModal.pixelSize')}</span>
                  <input aria-label={t('framingModal.pixelSize')}
                    type="number"
                    min={0}
                    step={0.01}
                    placeholder={t('framingModal.optionalPlaceholder')}
                    value={setup.custom.pixelSizeUm ?? ''}
                    onChange={e => updateCustom({ pixelSizeUm: e.target.value === '' ? null : Number(e.target.value) })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <span className={`text-[0.6875rem] ${panelText}`}>{t('framingModal.sensorW')}</span>
                  <input aria-label={t('framingModal.sensorW')} type="number" min={0.1} step={0.1} value={setup.custom.sensorWMm} onChange={e => updateCustom({ sensorWMm: Number(e.target.value) })} className={inputCls} />
                </div>
                <div>
                  <span className={`text-[0.6875rem] ${panelText}`}>{t('framingModal.sensorH')}</span>
                  <input aria-label={t('framingModal.sensorH')} type="number" min={0.1} step={0.1} value={setup.custom.sensorHMm} onChange={e => updateCustom({ sensorHMm: Number(e.target.value) })} className={inputCls} />
                </div>

                {/* Named-preset actions: save the current fields under a name
                    for reuse later, or manage the preset currently loaded. */}
                <div className="col-span-2">
                  {namingRig ? (
                    <div className="flex items-center gap-1.5">
                      <input aria-label={t('framingModal.rigNamePlaceholder')}
                        autoFocus
                        type="text"
                        value={rigNameDraft}
                        onChange={e => setRigNameDraft(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') confirmSaveRigAs();
                          // Stop this from also reaching the modal's own
                          // window-level Escape handler below, which would
                          // otherwise close the whole Framing modal in
                          // addition to just canceling the rename.
                          if (e.key === 'Escape') { e.stopPropagation(); cancelNamingRig(); }
                        }}
                        placeholder={t('framingModal.rigNamePlaceholder')}
                        className={inputCls}
                      />
                      <button
                        onClick={confirmSaveRigAs}
                        disabled={!rigNameDraft.trim()}
                        className={`shrink-0 p-1.5 rounded-lg border transition disabled:opacity-40 ${isDark ? 'border-slate-700 hover:bg-slate-800 text-emerald-400' : 'border-slate-200 hover:bg-slate-100 text-emerald-600'}`}
                        aria-label={t('framingModal.confirmSaveRig')}
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={cancelNamingRig}
                        className={`shrink-0 p-1.5 rounded-lg border transition ${isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-400' : 'border-slate-200 hover:bg-slate-100 text-slate-500'}`}
                        aria-label={t('framingModal.cancel')}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {currentRig && (
                        <button
                          onClick={handleUpdateCurrentRig}
                          className={`inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg border transition ${isDark ? 'border-slate-700 hover:bg-slate-800 text-accent-400' : 'border-slate-200 hover:bg-slate-100 text-accent-600'}`}
                        >
                          <Bookmark className="w-3.5 h-3.5" />
                          {t('framingModal.updateRig', { name: currentRig.name })}
                        </button>
                      )}
                      <button
                        onClick={startNamingRig}
                        className={`inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded-lg border transition ${isDark ? 'border-slate-700 hover:bg-slate-800 text-slate-300' : 'border-slate-200 hover:bg-slate-100 text-slate-600'}`}
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        {currentRig ? t('framingModal.saveRigAsNew') : t('framingModal.saveRigAs')}
                      </button>
                      {currentRig && (
                        <Tip text={t('framingModal.deleteRig')} describe={false} className="inline-flex shrink-0">
                          <button
                            onClick={handleDeleteCurrentRig}
                            className={`p-1.5 rounded-lg border transition ${isDark ? 'border-slate-700 hover:bg-slate-800 text-red-400' : 'border-slate-200 hover:bg-slate-100 text-red-500'}`}
                            aria-label={t('framingModal.deleteRig')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </Tip>
                      )}
                      {rigFlash && (
                        <span className={`inline-flex items-center gap-1 text-xs ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                          <Check className="w-3.5 h-3.5" />
                          {rigFlash === 'saved' ? t('framingModal.rigSaved') : t('framingModal.rigUpdated')}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                <p className={`col-span-2 text-[0.625rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                  {t('framingModal.customOpticsHint')}
                </p>
              </div>
            )}

            <div className={`rounded-xl border p-3 space-y-2.5 ${isDark ? 'border-slate-800 bg-slate-800/30' : 'border-slate-200 bg-slate-50'}`}>
              {!seestarImaging && (<>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-medium ${panelText}`}>{t('framingModal.mosaic')}</span>
                <Tip text={object ? t('framingModal.autoFitTitle') : t('framingModal.angularSizeUnknown')} describe={false} className="inline-flex">
                  <button
                    onClick={autoFit}
                    disabled={!object}
                    className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-lg border transition disabled:opacity-40 ${isDark ? 'border-slate-700 hover:bg-slate-800 text-accent-400' : 'border-slate-200 hover:bg-slate-100 text-accent-600'}`}
                  >
                    <Crosshair className="w-3 h-3" /> {t('framingModal.autoFit')}
                  </button>
                </Tip>
              </div>
              {stepper(cols, setCols, 1, 8, t('framingModal.columns'))}
              {stepper(rows, setRows, 1, 8, t('framingModal.rows'))}
              <div className="flex items-center justify-between gap-2">
                <span className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('framingModal.overlap')}</span>
                <Select aria-label={t('framingModal.overlap')} value={overlap} onChange={e => setOverlap(Number(e.target.value))} isDark={isDark} size="sm" className="w-auto">
                  {OVERLAP_OPTIONS.map(o => <option key={o} value={o}>{Math.round(o * 100)}%</option>)}
                </Select>
              </div>
              </>)}
              <div className={`${seestarImaging ? '' : 'border-t pt-2.5 '}space-y-1.5`} style={seestarImaging ? undefined : { borderColor: isDark ? 'rgba(51,65,85,0.6)' : 'rgba(226,232,240,0.8)' }}>
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="native-mosaic-scale" className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('framingModal.nativeMosaic')}</label>
                  <span className={`text-sm font-medium tabular-nums ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                    {isNative ? formatMosaicScale(nativeScale) : t('framingModal.nativeMosaicOff')}
                  </span>
                </div>
                <input
                  id="native-mosaic-scale"
                  type="range"
                  min={MOSAIC_SCALE_MIN}
                  max={MOSAIC_SCALE_MAX}
                  step={MOSAIC_SCALE_STEP}
                  value={nativeScale}
                  onChange={e => setNativeScale(snapMosaicScale(Number(e.target.value)))}
                  className="w-full accent-accent-500"
                  aria-valuetext={isNative ? formatMosaicScale(nativeScale) : t('framingModal.nativeMosaicOff')}
                />
                <div className={`flex justify-between text-[0.625rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                  <span>{t('framingModal.nativeMosaicOff')}</span>
                  <span>{formatMosaicScale(MOSAIC_SCALE_MAX)}</span>
                </div>
                {isNative && (
                  <p className={`text-[0.625rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                    {t('framingModal.nativeMosaicHint')}
                  </p>
                )}
              </div>
            </div>

            {/* Readout */}
            <div className={`space-y-1.5 text-xs ${panelText}`}>
              <Row label={t('framingModal.frameFov')} value={`${formatFovDeg(fov.widthDeg)} × ${formatFovDeg(fov.heightDeg)}`} isDark={isDark} />
              {fov.arcsecPerPixel != null && (
                <Row label={t('framingModal.plateScale')} value={t('framingModal.plateScaleValue', { value: fov.arcsecPerPixel.toFixed(2) })} isDark={isDark} />
              )}
              {(tileCount > 1 || isNative) && (
                <Row label={t('framingModal.coverage')} value={`${formatFovDeg(coverage.coverageWidthDeg)} × ${formatFovDeg(coverage.coverageHeightDeg)}`} isDark={isDark} />
              )}
              {!isNative && <Row label={t('framingModal.tiles')} value={String(tileCount)} isDark={isDark} />}
              {object && <Row label={t('framingModal.objectSize')} value={`${object.widthArcmin.toFixed(1)}′ × ${object.heightArcmin.toFixed(1)}′`} isDark={isDark} />}
              <div className="flex items-center justify-between pt-1.5">
                <span className={isDark ? 'text-slate-500' : 'text-slate-400'}>{t('framingModal.verdict')}</span>
                {fit && fitStrings ? (
                  <FitBadge tag={fit.tag} label={fitStrings.short} title={fitStrings.label} isDark={isDark} />
                ) : (
                  <span className={isDark ? 'text-slate-500' : 'text-slate-400'}>{t('framingModal.angularSizeUnknown')}</span>
                )}
              </div>
              {fit && fitStrings && (
                <p className={isDark ? 'text-slate-500' : 'text-slate-400'}>{fitStrings.label}</p>
              )}
            </div>

            {seestarImaging && (
              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => seestarImaging.onImage(isNative ? { scale: nativeScale, angle: rotationDeg, starMapAngle: skyTurn } : null)}
                  disabled={seestarImaging.busy}
                  className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition bg-action hover:bg-action-hover disabled:opacity-50 ${isDark ? 'text-slate-950' : 'text-action-ink'}`}
                >
                  {seestarImaging.busy ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Camera className="w-4 h-4" aria-hidden="true" />}
                  {isNative ? t('framingModal.imageMosaic', { scale: formatMosaicScale(nativeScale) }) : t('framingModal.imageNow')}
                </button>
                {seestarImaging.error && <p role="alert" className="text-xs text-red-500">{seestarImaging.error}</p>}
              </div>
            )}

            {onSaveFraming && (
              <button
                onClick={handleSaveFraming}
                className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  justSaved
                    ? isDark ? 'border-emerald-800 bg-emerald-900/30 text-emerald-400' : 'border-emerald-200 bg-emerald-50 text-emerald-600'
                    : isDark ? 'border-slate-700 hover:bg-slate-800 text-accent-400' : 'border-slate-200 hover:bg-slate-100 text-accent-600'
                }`}
              >
                {justSaved ? <Check className="w-3.5 h-3.5" /> : <Save className="w-3.5 h-3.5" />}
                {justSaved ? t('framingModal.framingSaved') : t('framingModal.saveFraming')}
              </button>
            )}
          </div>
        </div>

        <div className={`px-5 py-3 border-t text-[0.6875rem] ${isDark ? 'border-slate-700/40 text-slate-500' : 'border-slate-200 text-slate-400'}`}>
          {t('framingModal.fovDisclaimer')}
        </div>
      </div>
    </div>
    {rigToDelete && (
      <ConfirmModal
        title={t('framingModal.deleteRig')}
        message={t('framingModal.deleteRigConfirm', { name: rigToDelete.name })}
        onConfirm={() => {
          const rig = rigToDelete;
          setRigToDelete(null);
          deleteCustomRig(rig.id);
          setSavedRigs(prev => prev.filter(r => r.id !== rig.id));
          setProfileId(CUSTOM_FOV_PROFILE_ID);
        }}
        onCancel={() => setRigToDelete(null)}
      />
    )}
    </>
  );
}

function Row({ label, value, isDark }: { label: string; value: string; isDark: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className={isDark ? 'text-slate-500' : 'text-slate-400'}>{label}</span>
      <span className={`font-medium tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{value}</span>
    </div>
  );
}
