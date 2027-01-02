import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Checkbox } from '../components/ui/Checkbox';
import { Tip } from '../components/ui/Tip';
import { ConfirmModal } from '../components/ConfirmModal';
import { InfoTooltip } from '../components/settings/SettingsUI';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, ChevronLeft, Crop, Download, Eraser, Focus, Loader2, Palette, Redo2, RotateCcw, SlidersHorizontal, Sparkles, Star, Undo2, Waves, Wand2 } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useBuiltInTools } from '../hooks/useBuiltInTools';
import { useAuth } from '../contexts/AuthContext';
import { Button } from '../components/ui/Button';
import { RADIO } from '../components/ui/radioClass';
import { Canvas, type View } from '../components/processing/Canvas';
import { plainAdjust, same, textOf, toolWork, untouched, withoutStep, type Before, type Holding } from '../components/processing/compare';
import { HoldToCompare } from '../components/processing/HoldToCompare';
import { SnapshotsPanel } from '../components/processing/SnapshotsPanel';
import { BatchPanel } from '../components/processing/BatchPanel';
import { FactsBar } from '../components/processing/FactsBar';
import { HistogramPanel } from '../components/processing/HistogramPanel';
import { Loupe } from '../components/processing/Loupe';
import type { Spot } from '../components/processing/region';
import { ViewSwitch } from '../components/processing/ViewSwitch';
import { LeaveProcessing } from '../components/processing/LeaveProcessing';
import { useRecipeHistory } from '../components/processing/useRecipeHistory';
import { useSettled } from '../components/processing/useSettled';
import { useZoom } from '../components/processing/useZoom';
import { autoPlan, madeWith, type AutoLook, type AutoMethod, type AutoStage } from '../components/processing/autoPlan';
import { openingStep, rememberStep, type Step } from '../components/processing/lastStep';
import { LookSwitch } from '../components/processing/LookSwitch';
import { usePreview } from '../components/processing/usePreview';
import { exportImageEdit, getImageEdit, imageIdForFile, matchCatalogColor, type CatalogColor, getSnapshots, getStageThumbs, previewImageEdit, saveImageEdit, stopImageTools, type EditSnapshot, type ImageEdit, type Recipe, type StretchProfileId } from '../lib/api/imageEdits';
import { PROJECTS_QUERY_KEY } from '../lib/api/projects';
import { Select } from '../components/ui/Select';
import { finishedAdjust } from '../lib/finishedAdjust';
import { activeLocale } from '../lib/formatLocale';
import { pixelsOfBlob } from '../lib/histogram';
import type { CropBox } from '../lib/cropBox';
import { rangeStyle } from '../lib/rangeStyle';
import { setUiSetting } from '../lib/uiSettings';
import { useClickOutside } from '../hooks/useClickOutside';

/** What Auto process is working through: the steps still to apply, and how many have been. */
interface AutoRun { stages: AutoStage[]; done: number }
const AUTO_METHOD_KEY = 'nebulis-edit-auto-method';
const AUTO_LOOK_KEY = 'nebulis-edit-look';

const PREVIEW_SIZE = 1400;
/** A program's name is the same in every language. */
const GRAXPERT = 'GraXpert';
/** A program's name, not translated. */
const STARNET = 'StarNet';
/** The smallest share of a side the server keeps. */
const SMALLEST = 0.05;
/** Where a Sharpen slider starts when its button is pressed. */
const SHARPEN_START = 0.5;
/** Where the outside programs' locations are set. */
const TOOL_SETTINGS = '/settings?tab=library&section=processing';

const ON_MAC = /Mac|iPhone|iPad/.test(navigator.platform);
const UNDO_KEYS = ON_MAC ? '⌘Z' : 'Ctrl+Z';
const REDO_KEYS = ON_MAC ? '⇧⌘Z' : 'Ctrl+Shift+Z';

const WHOLE: CropBox = { x1: 0, y1: 0, x2: 1, y2: 1 };
const boxOf = (crop: Recipe['crop']): CropBox =>
  ({ x1: crop?.left ?? 0, y1: crop?.top ?? 0, x2: 1 - (crop?.right ?? 0), y2: 1 - (crop?.bottom ?? 0) });

function cropOf(box: CropBox): Recipe['crop'] {
  const round = (v: number) => Math.round(Math.max(0, v) * 1000) / 1000;
  const crop = {
    left: round(Math.min(box.x1, box.x2)), top: round(Math.min(box.y1, box.y2)),
    right: round(1 - Math.max(box.x1, box.x2)), bottom: round(1 - Math.max(box.y1, box.y2)),
  };
  return Object.values(crop).some(v => v > 0) ? crop : null;
}

/** One linear picture taken to a finished one. The server draws it, so what shows here is what is saved. */
export function EditImage() {
  const { imageId = '' } = useParams<{ imageId: string }>();
  const location = useLocation();
  // A telescope's stack comes as a file path and gets its id first (lib/processLink.ts).
  const filePath = imageId === 'file' ? new URLSearchParams(location.search).get('path') : null;
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const { processing } = useBuiltInTools();
  const back = (location.state as { back?: string } | null)?.back ?? '/projects';
  const edit = useQuery({ queryKey: ['image-edit', imageId], queryFn: () => getImageEdit(imageId), enabled: isAdmin && processing && !filePath, retry: false, gcTime: 0 });
  const fromFile = useQuery({ queryKey: ['image-edit-file', filePath], queryFn: () => imageIdForFile(filePath ?? ''), enabled: isAdmin && processing && !!filePath, retry: false, gcTime: 0 });

  const backLink = (
    <Link to={back} className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium hover:text-accent-500 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      {t('edit.back')}
    </Link>
  );
  if (processing && filePath && fromFile.data) return <Navigate to={`/edit/${encodeURIComponent(fromFile.data.imageId)}`} replace state={location.state} />;
  if (edit.data && isAdmin && processing) return <Editor key={imageId} edit={edit.data} backLink={backLink} />;
  return (
    <div className="mx-auto max-w-[112.5rem] space-y-3 px-4 py-8 sm:px-6 lg:px-8">
      {backLink}
      {!isAdmin ? <p className="text-sm">{t('edit.adminOnly')}</p>
        : !processing ? <p className="text-sm">{t('edit.turnedOff')} <Link to="/settings?tab=library&section=processing" className="font-medium text-accent-500 hover:underline">{t('edit.turnedOffSettings')}</Link></p>
        : edit.isLoading || fromFile.isLoading ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
        : <p role="alert" className={`text-sm ${isDark ? 'text-red-400' : 'text-red-700'}`}>{t('edit.cannotOpen')}</p>}
    </div>
  );
}

function Editor({ edit, backLink }: { edit: ImageEdit; backLink: ReactNode }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [recipe, setRecipe] = useState<Recipe>(edit.recipe);
  // The background settings chosen before Remove background is pressed, and kept while it is put back.
  const [backgroundChoice, setBackgroundChoice] = useState(edit.recipe.background ?? edit.autoRecipe.background);
  // Likewise for denoise: the method and strength are shown before Remove noise is pressed.
  const [denoiseChoice, setDenoiseChoice] = useState(edit.recipe.denoise ?? edit.autoRecipe.denoise);
  // Which color fixes are ticked before Balance the colors is pressed.
  const [colorChoice, setColorChoice] = useState({ neutralSky: edit.recipe.color?.neutralSky ?? true, starBalance: edit.recipe.color?.starBalance ?? true, greenCast: edit.recipe.color?.greenCast ?? true, greenFull: edit.recipe.color?.greenFull ?? false, catalog: edit.recipe.color?.catalog ?? null });
  const [step, setStep] = useState<Step>(() => openingStep(edit));
  const goTo = (next: Step) => { setStep(next); rememberStep(edit.imageId, next); };
  const [autoRun, setAutoRun] = useState<AutoRun | null>(null);
  const [autoMenuOpen, setAutoMenuOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const autoMenuRef = useRef<HTMLDivElement>(null);
  useClickOutside(autoMenuRef, () => setAutoMenuOpen(false), { enabled: autoMenuOpen, closeOnEscape: true });
  const [autoMethod, setAutoMethod] = useState<AutoMethod>(() => {
    try { if (localStorage.getItem(AUTO_METHOD_KEY) === 'native') return 'native'; } catch { /* ignore */ }
    return 'graxpert';
  });
  const [autoLook, setAutoLook] = useState<AutoLook>(() => {
    try { if (localStorage.getItem(AUTO_LOOK_KEY) === 'vivid') return 'vivid'; } catch { /* ignore */ }
    return 'natural';
  });
  const pickAutoLook = (look: AutoLook) => {
    setAutoLook(look);
    try { setUiSetting(AUTO_LOOK_KEY, look); } catch { /* ignore */ }
  };
  const [view, setView] = useState<View>('fit');
  const [holding, setHolding] = useState<Holding>(null);
  // A snapshot held against the picture in place of the current step's own comparison.
  const [against, setAgainst] = useState<EditSnapshot | null>(null);
  const snapshotList = useQuery({ queryKey: ['image-edit-snapshots', edit.imageId], queryFn: () => getSnapshots(edit.imageId) });
  // A button ends only its own press: pressing one takes the focus from the other, which then lets go.
  const holdOriginal = useCallback((on: boolean) => setHolding(now => on ? 'original' : now === 'original' ? null : now), []);
  const holdStep = useCallback((on: boolean) => setHolding(now => on ? 'step' : now === 'step' ? null : now), []);
  const [focus, setFocus] = useState<Spot>({ x: 0.5, y: 0.5 });
  const [loupeLevel, setLoupeLevel] = useState(1);
  /** The box being drawn, before Apply. */
  const [draft, setDraft] = useState<CropBox | null>(null);
  const settled = useSettled(recipe, 250);
  // Opening a picture starts nothing slow. GraXpert and StarNet run once a button here asks them for something: Run, Auto
  // process, or a step or crop that changes what they have to do.
  const [startTools, setStartTools] = useState(false);
  if (!startTools && toolWork(recipe) !== toolWork(edit.recipe)) setStartTools(true);
  const preview = usePreview(edit.imageId, settled, PREVIEW_SIZE, { startTools });
  // The size of the picture the stage shows: the whole of it while the crop is drawn.
  const cut = step === 'crop' ? null : settled.crop;
  const zoomer = useZoom(edit.width * (1 - (cut?.left ?? 0) - (cut?.right ?? 0)), edit.height * (1 - (cut?.top ?? 0) - (cut?.bottom ?? 0)), step === 'crop');
  const thumbs = useQuery({
    queryKey: ['image-edit-stages', edit.imageId, settled],
    queryFn: () => getStageThumbs(edit.imageId, settled),
    placeholderData: keepPreviousData,
    gcTime: 0,
    retry: false,
  });

  // Saved once the sliders rest, so the picture opens as it was left.
  // Compared with the last one sent, not the first: undoing back to the start is a change to save too.
  const sent = useRef(edit.recipe);
  useEffect(() => {
    if (settled === sent.current) return;
    sent.current = settled;
    void saveImageEdit(edit.imageId, settled).catch(() => {});
  }, [edit.imageId, settled]);

  // Nobody is left to see the result, so the computer is not kept busy with it. An export still runs to its end.
  useEffect(() => {
    if (!startTools) return;
    const stop = () => stopImageTools(edit.imageId);
    window.addEventListener('pagehide', stop);
    return () => { window.removeEventListener('pagehide', stop); stop(); };
  }, [edit.imageId, startTools]);

  // The settings are kept as they change; this is what the last picture was saved with, or what the page opened with.
  const [pictured, setPictured] = useState(() => textOf(edit.recipe));
  // The settings the last picture was saved with, while this page has been open.
  const [saved, setSaved] = useState<string | null>(null);
  const exported = useMutation({
    mutationFn: (format: 'jpeg' | 'png' | 'tiff') => exportImageEdit(edit.imageId, recipe, format),
    onSuccess: () => {
      setPictured(textOf(recipe));
      setSaved(textOf(recipe));
      for (const key of ['processedImages', 'processed-images-all', 'all-library-images', 'object-media', 'library-objects', 'library-sessions']) void queryClient.invalidateQueries({ queryKey: [key] });
      void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
    },
  });

  // Measured on the picture as it is with Adjust left alone, at full preview size so the grain is not averaged away.
  const adjustedByItself = useMutation({
    mutationFn: async () => {
      const drawn = await previewImageEdit(edit.imageId, { ...recipe, adjust: edit.autoRecipe.adjust }, PREVIEW_SIZE, { startTools });
      const pixels = 'blob' in drawn ? await pixelsOfBlob(drawn.blob, PREVIEW_SIZE) : null;
      return pixels ? finishedAdjust(pixels, edit.color) : null;
    },
    onSuccess: next => { if (next) setRecipe(now => ({ ...now, adjust: { ...now.adjust, ...next } })); },
  });

  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const edge = isDark ? 'border-slate-800' : 'border-slate-200';
  const panel = `${edge} ${isDark ? 'bg-slate-900' : 'bg-white'}`;
  const { stretch, adjust, background, color, denoise, crop, sharpen } = recipe;
  const percent = (v: number) => `${Math.round(v * 100)}%`;
  const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
  const usesGraxpert = background?.method === 'graxpert' && edit.graxpert;
  const shownBackground = background ?? backgroundChoice;
  const shownGraxpert = shownBackground?.method === 'graxpert' && edit.graxpert;
  const changeBackground = (change: Partial<NonNullable<Recipe['background']>>) => {
    if (!shownBackground) return;
    const next = { ...shownBackground, ...change };
    setBackgroundChoice(next);
    if (background) setRecipe({ ...recipe, background: next });
  };
  /** Said in place of "removed" while the step's tool has not been run. */
  const notRunYet = (withTool: boolean) => (withTool && preview.notRun === GRAXPERT ? t('edit.notRunYet') : null);
  const shownDenoise = denoise ?? denoiseChoice;
  const denoisesWithGraxpert = shownDenoise?.method === 'graxpert' && edit.graxpert;
  const changeDenoise = (change: Partial<NonNullable<Recipe['denoise']>>) => {
    if (!shownDenoise) return;
    const next = { ...shownDenoise, ...change };
    setDenoiseChoice(next);
    if (denoise) setRecipe({ ...recipe, denoise: next });
  };
  // What each of the two panels has moved, said in the step list.
  const skyShown = adjust.skyCut > 0 ? 1 : adjust.skyDark;
  const adjustments = [
    adjust.brightness !== 0 && `${t('edit.brightness')} ${signed(adjust.brightness)}`,
    adjust.contrast !== 0 && `${t('edit.contrast')} ${signed(adjust.contrast)}`,
    adjust.saturation !== 1 && `${t('edit.saturation')} ${percent(adjust.saturation)}`,
    adjust.localContrast !== 0 && `${t('edit.localContrast')} ${percent(adjust.localContrast)}`,
    adjust.veil !== 0 && `${t('edit.veil')} ${percent(adjust.veil)}`,
    skyShown !== 0 && `${t('edit.skyCut')} ${percent(skyShown)}`,
    adjust.gasColor !== 0 && `${t('edit.gasColor')} ${percent(adjust.gasColor)}`,
  ].filter((part): part is string => !!part);
  const starsSummary = () => {
    const stars = recipe.stars;
    if (stars?.method === 'starnet' && stars.putBack !== null) return `${STARNET} ${percent(stars.putBack)}`;
    if (stars && stars.reduce > 0) return t('edit.sumReduced', { percent: Math.round(stars.reduce * 100) });
    if (adjust.starColor > 0) return t('edit.sumColors', { percent: Math.round(adjust.starColor * 100) });
    return t('edit.sumOff');
  };
  const kept = crop ? (1 - crop.left - crop.right) * (1 - crop.top - crop.bottom) : 1;

  const steps: { id: Exclude<Step, 'export'>; icon: typeof Crop; on: boolean; summary: string }[] = [
    { id: 'crop', icon: Crop, on: !!crop, summary: crop ? t('edit.sumTrimmed', { percent: Math.round((1 - kept) * 100) }) : t('edit.wholePicture') },
    ...(edit.linear ? [{ id: 'background' as const, icon: Eraser, on: !!background, summary: !background ? t('edit.sumOff') : usesGraxpert ? GRAXPERT : t('edit.builtIn') }] : []),
    ...(edit.linear && edit.color ? [{ id: 'color' as const, icon: Palette, on: !!color, summary: color ? t('edit.sumBalanced') : t('edit.sumOff') }] : []),
    ...(edit.linear ? [
      { id: 'sharpen' as const, icon: Focus, on: !!sharpen, summary: sharpen ? t('edit.sumSharpened', { objects: percent(sharpen.objects), stars: percent(sharpen.stars) }) : t('edit.sumOff') },
      { id: 'denoise' as const, icon: Waves, on: !!denoise, summary: denoise ? `${denoisesWithGraxpert ? GRAXPERT : t('edit.builtIn')}, ${percent(denoise.strength)}` : t('edit.sumOff') },
    ] : []),
    // A picture that is already stretched has only the star colors to fix, and a gray one not even that.
    ...(edit.linear || edit.color ? [{ id: 'stars' as const, icon: Star, on: !!recipe.stars || adjust.starColor > 0, summary: starsSummary() }] : []),
    ...(edit.linear ? [
      { id: 'stretch' as const, icon: Wand2, on: !!stretch, summary: stretch ? t('edit.sumSky', { percent: Math.round(stretch.background * 100) }) : t('edit.sumOff') },
    ] : []),
    { id: 'adjust', icon: SlidersHorizontal, on: adjustments.length > 0, summary: adjustments.join(', ') || t('edit.sumUnchanged') },
  ];

  const original: Before = { recipe: untouched(edit, settled.crop), label: t('edit.original'), alt: t('edit.originalAlt', { name: edit.name }) };
  // The current step alone left out, when it changes anything.
  const left = step === 'crop' || step === 'export' ? null : withoutStep(settled, step, edit.autoRecipe);
  let without: Before | null = null;
  if (left) {
    const label = step === 'stretch' ? t('edit.autoStretch') : t('edit.without', { step: t(`edit.${step}`) });
    without = { recipe: left, label, alt: step === 'stretch' ? `${label} ${edit.name}` : t('edit.withoutAlt', { name: edit.name, step: t(`edit.${step}`) }) };
  }

  if (against && step !== 'crop') {
    without = { recipe: { ...against.recipe, crop: settled.crop }, label: against.name, alt: t('edit.snapshotAlt', { name: edit.name, snapshot: against.name }) };
  }

  const choose = (next: Step) => { setDraft(null); if (next === 'crop') zoomer.fit(); goTo(next); };
  // The slider's own track is dark: on the light theme's white card it takes a tint of gray instead.
  const lightTrack = isDark ? undefined : { '--range-track': 'color-mix(in srgb, var(--color-slate-500) 25%, transparent)' };
  const slider = (label: string, value: number, min: number, max: number, stepBy: number, shown: string, set: (v: number) => void, centered = false) => (
    <label className="block space-y-1">
      <span className="flex justify-between text-sm">
        {label}
        <span className={`tabular-nums ${quiet}`}>{shown}</span>
      </span>
      <input type="range" className="nebulis-range" style={{ ...rangeStyle(value, min, max, centered), ...lightTrack }} min={min} max={max} step={stepBy} value={value} onChange={e => set(Number(e.target.value))} />
    </label>
  );
  const check = (label: string, checked: boolean, set: (on: boolean) => void, tip?: string) => (
    <Tip text={tip} className="flex">
      <Checkbox checked={checked} onChange={set}>{label}</Checkbox>
    </Tip>
  );

  // No box until one is drawn or asked for with Auto crop: the picture opens plain, even over a kept crop.
  // The sliders still start from the kept crop, and moving one draws the box.
  const box = draft;
  const shape = box ?? (crop ? boxOf(crop) : WHOLE);
  const trims = { left: Math.min(shape.x1, shape.x2), right: 1 - Math.max(shape.x1, shape.x2), top: Math.min(shape.y1, shape.y2), bottom: 1 - Math.max(shape.y1, shape.y2) };
  const setTrim = (side: keyof typeof trims, value: number) => {
    const next = { ...trims, [side]: value };
    const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const;
    next[side] = Math.min(value, 1 - SMALLEST - next[opposite[side]]);
    setDraft({ x1: next.left, y1: next.top, x2: 1 - next.right, y2: 1 - next.bottom });
  };
  const applyCrop = () => {
    setRecipe({ ...recipe, crop: cropOf(shape) });
    choose(edit.linear ? 'background' : 'adjust');
  };

  // GraXpert when it was asked for and is there, else the built-in way, with a link to where it is set up.
  const methodChoice = (name: string, chosen: 'graxpert' | 'native', pick: (method: 'graxpert' | 'native') => void, about?: string) => (
    <fieldset className="space-y-2">
      <legend className={`mb-1 text-xs font-medium ${quiet}`}>
        <span className="flex items-center gap-1.5">
          {t('edit.method')}
          {about && <InfoTooltip text={about} isDark={isDark} />}
        </span>
      </legend>
      {(['graxpert', 'native'] as const).map(method => (
        <label key={method} className={`flex items-center gap-2 text-sm ${method === 'graxpert' && !edit.graxpert ? 'opacity-50' : ''}`}>
          <input type="radio" name={name} className={RADIO} disabled={method === 'graxpert' && !edit.graxpert} checked={chosen === method} onChange={() => pick(method)} />
          {method === 'graxpert' ? GRAXPERT : t('edit.builtIn')}
        </label>
      ))}
    </fieldset>
  );
  const notFound = (message: string) => (
    <p className={`text-xs ${quiet}`}>
      {message}{' '}
      <Link to={TOOL_SETTINGS} className="font-medium text-accent-500 hover:underline">{t('edit.openSettings')}</Link>
    </p>
  );
  const noGraxpert = !edit.graxpert && notFound(t('edit.noGraxpert'));
  // With the colors calibrated, the stretch treats them as one; without, each gets its own curve, which hides a cast.
  const setColor = (change: Partial<NonNullable<Recipe['color']>> | null) => {
    const next = change && { neutralSky: true, starBalance: true, greenCast: true, greenFull: false, catalog: null, ...color, ...change };
    const on = !!next && (next.neutralSky || next.starBalance || next.greenCast);
    setRecipe({ ...recipe, color: on ? next : null, stretch: stretch && { ...stretch, linked: on } });
  };
  // Matching the stars to the Gaia catalog: an online lookup the server does, so it can fail in ways the page names.
  const [matching, setMatching] = useState(false);
  const [matchFailed, setMatchFailed] = useState<Extract<CatalogColor, { ok: false }>['reason'] | null>(null);
  const matchNow = async () => {
    setMatching(true);
    setMatchFailed(null);
    try {
      const result = await matchCatalogColor(edit.imageId);
      if (result.ok) setColor({ catalog: result.gains, starBalance: true });
      else setMatchFailed(result.reason);
    } catch {
      setMatchFailed('offline');
    } finally {
      setMatching(false);
    }
  };
  // GraXpert for the background and denoise when it is chosen and found, else the built-in way.
  const autoUses: AutoMethod = autoMethod === 'graxpert' && edit.graxpert ? 'graxpert' : 'native';
  const pickAutoMethod = (method: AutoMethod) => {
    setAutoMethod(method);
    try { setUiSetting(AUTO_METHOD_KEY, method); } catch { /* ignore */ }
  };
  // Auto process applies one recommended step at a time and waits for the picture to show it, so the page
  // shows the picture improving and which step is at work, not one long wait on whatever step was open.
  const [autoMatching, setAutoMatching] = useState(false);
  const runAuto = async () => {
    setStartTools(true);
    setAutoMenuOpen(false);
    // The star catalog first, so the color step has it: a first match solves the picture and asks for the stars, a later one is kept.
    let catalog: [number, 1, number] | null = null;
    if (edit.autoRecipe.color && edit.color) {
      setAutoMatching(true);
      try { const result = await matchCatalogColor(edit.imageId); if (result.ok) catalog = result.gains; } catch { /* the usual star balance */ } finally { setAutoMatching(false); }
    }
    const { start, stages } = autoPlan(edit, autoLook, autoUses, adjust, catalog);
    const tint = autoLook === 'vivid' ? edit.vividRecipe.color : edit.autoRecipe.color;
    if (tint) setColorChoice({ ...tint, catalog });
    setDraft(null);
    goTo('adjust');
    setView('fit');
    setRecipe(start);
    setAutoRun({ stages, done: 0 });
  };
  useEffect(() => {
    if (!autoRun) return;
    if (preview.error) return;
    // Wait for the picture of exactly what was asked, then add the next step.
    if (settled !== recipe || !preview.current) return;
    const next = autoRun.stages[autoRun.done];
    // Each step waits on the picture the server renders for the one before, which is outside React.
    /* eslint-disable react-hooks/set-state-in-effect */
    if (!next) { setAutoRun(null); return; }
    setRecipe(next.apply(recipe));
    setAutoRun({ ...autoRun, done: autoRun.done + 1 });
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [autoRun, settled, recipe, preview]);
  const setStretch = (change: Partial<NonNullable<Recipe['stretch']>>) => stretch && setRecipe({ ...recipe, stretch: { ...stretch, ...change } });
  // The profile whose numbers the stretch has, or Custom once a slider has moved off all of them.
  const profileOf = (current: NonNullable<Recipe['stretch']>): StretchProfileId | 'custom' =>
    (Object.keys(edit.profiles) as StretchProfileId[]).find(id => {
      const p = edit.profiles[id];
      return p.background === current.background && p.blackSigma === current.blackSigma && p.lift === current.lift && p.shoulder === current.shoulder;
    }) ?? 'custom';
  const pickProfile = (id: string) => { if (id in edit.profiles) setStretch(edit.profiles[id as StretchProfileId]); };
  // A snapshot's settings back, and the choices shown before a step is pressed with them, so the boxes match the picture.
  const restore = (next: Recipe) => {
    setRecipe(next);
    if (next.background) setBackgroundChoice(next.background);
    if (next.denoise) setDenoiseChoice(next.denoise);
    if (next.color) setColorChoice(next.color);
  };
  const processing = !!autoRun || autoMatching;
  const stepNames = new Intl.ListFormat(activeLocale(), { type: 'conjunction' });
  // What to do next, so one button is amber: Auto process until there is work to save, then Export, then the way back.
  // While the Auto process menu holds choices that have not been run, its own Run button takes the amber from all of them.
  const processed = !!(background || color || sharpen || denoise || recipe.stars);
  const worked = processed || !same(recipe, edit.recipe);
  const made = madeWith(recipe, edit);
  const runNext = autoMenuOpen && !processing && (!processed || (!!made.look && made.look !== autoLook) || (!!made.method && made.method !== autoUses));
  const exportNext = worked && !processing && textOf(recipe) !== saved;
  const autoNext = !exportNext && !runNext && step !== 'export';
  const justSaved = exported.isSuccess && !exportNext;
  // Nothing may be moved while Auto process is at work: its next step would write over it. A run that failed has no Stop, so it locks nothing.
  const locked = processing && !preview.error;
  const history = useRecipeHistory(recipe, settled, processing, next => { setDraft(null); restore(next); });
  // StarNet when it is set up, unless the owner picks the built-in way; the choice is kept while the slider is at zero.
  const [starChoice, setStarChoice] = useState<'native' | 'starnet'>(edit.recipe.stars?.method ?? (edit.starnet ? 'starnet' : 'native'));
  const starMethod = edit.starnet ? (recipe.stars?.method ?? starChoice) : 'native';
  const pickStarMethod = (method: 'native' | 'starnet') => {
    setStarChoice(method);
    if (recipe.stars) setRecipe({ ...recipe, stars: { ...recipe.stars, method } });
  };
  // Reduce stars and Stretch stars on their own share one record; with neither on there is none.
  const putBack = starMethod === 'starnet' ? (recipe.stars?.putBack ?? null) : null;
  const setStars = (change: { reduce?: number; putBack?: number | null }) => {
    const next = { reduce: recipe.stars?.reduce ?? 0, method: starMethod, putBack, ...change };
    setRecipe({ ...recipe, stars: next.reduce > 0 || next.putBack !== null ? next : null });
  };
  // Each part is turned on by its own button and set by its own slider; both at zero is no sharpening at all.
  const setSharpen = (part: 'objects' | 'stars', value: number) => {
    const next = { objects: sharpen?.objects ?? 0, stars: sharpen?.stars ?? 0, [part]: value };
    setRecipe({ ...recipe, sharpen: next.objects > 0 || next.stars > 0 ? next : null });
  };
  const setAdjust = (change: Partial<Recipe['adjust']>) => setRecipe({ ...recipe, adjust: { ...adjust, ...change } });
  // Fix star colors is kept with the other finishing numbers but belongs to Stars, so each Reset leaves the other's alone.
  const resetStars = () => setRecipe({ ...recipe, stars: null, adjust: { ...adjust, starColor: 0 } });
  const resetAdjust = () => setRecipe({ ...recipe, adjust: { ...plainAdjust, starColor: adjust.starColor } });
  // The one Reset every step has, beside its title, and off when the step changes nothing. Stretch has Auto instead.
  const stepReset: Partial<Record<Step, { changes: boolean; reset: () => void }>> = {
    crop: { changes: !!crop || !!draft, reset: () => { setDraft(null); setRecipe({ ...recipe, crop: null }); } },
    background: { changes: !!background, reset: () => setRecipe({ ...recipe, background: null }) },
    color: { changes: !!color, reset: () => setColor(null) },
    sharpen: { changes: !!sharpen, reset: () => setRecipe({ ...recipe, sharpen: null }) },
    denoise: { changes: !!denoise, reset: () => setRecipe({ ...recipe, denoise: null }) },
    stars: { changes: !!recipe.stars || adjust.starColor > 0, reset: resetStars },
    adjust: { changes: !same(adjust, { ...plainAdjust, starColor: adjust.starColor }), reset: resetAdjust },
  };
  const resettable = stepReset[step];

  return (
    // One window-high workspace: tools at the top, panels down both sides, the picture taking everything between.
    // No wider than the rest of the app, so its edges line up with the top bar's. The nav is 4rem and a border, so it grows with
    // the interface size: a height in pixels would leave the page scrolling.
    <div className={`${edge} mx-auto flex w-full max-w-[112.5rem] flex-col overflow-hidden h-[calc(100dvh-var(--nav-h)-1px)] min-[112.5rem]:border-x`}>
      {/* Raised over the columns: Space makes each panel its own layer, which drew the Auto process menu under the right one. */}
      <header className={`${panel} relative z-30 flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2`}>
        <div className="flex min-w-0 flex-1 basis-36 items-center gap-3">
          {backLink}
          <div className="min-w-0">
            <h1 className={`truncate font-display text-xl font-bold leading-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{edit.objectName}</h1>
            <p className={`truncate text-xs ${quiet}`} title={edit.name}>{edit.name}</p>
          </div>
        </div>
        <div className="flex flex-1 basis-auto flex-wrap items-center justify-end gap-2">
          <div className="flex items-center gap-1">
            <Tip text={t('edit.undoTip', { keys: UNDO_KEYS })} describe={false} className="inline-flex">
              <Button variant="ghost" className="px-3!" aria-label={t('edit.undo')} disabled={!history.canUndo} onClick={history.undo}>
                <Undo2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </Tip>
            <Tip text={t('edit.redoTip', { keys: REDO_KEYS })} describe={false} className="inline-flex">
              <Button variant="ghost" className="px-3!" aria-label={t('edit.redo')} disabled={!history.canRedo} onClick={history.redo}>
                <Redo2 className="h-4 w-4" aria-hidden="true" />
              </Button>
            </Tip>
            <Tip text={t('edit.resetTip')} className="inline-flex">
              <Button variant="ghost" disabled={processing} onClick={() => setConfirmReset(true)}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                {t('edit.resetAll')}
              </Button>
            </Tip>
          </div>
          <span className={`hidden h-6 w-px sm:block ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`} aria-hidden="true" />
          {edit.linear && (
            // Every recommended step at once. What was set under Adjust is left as it is.
            <div ref={autoMenuRef} className="relative min-w-64">
              {/* One button in two parts: it names the look it gives, and the arrow opens the look and the method it uses. */}
              <div className={`flex overflow-hidden ${autoMenuOpen ? 'rounded-t-xl' : 'rounded-xl'}`}>
                <Button variant={autoNext ? 'primary' : 'secondary'} className="flex-1 rounded-none!" disabled={processing} onClick={() => { void runAuto(); }}>
                  <Sparkles className="h-4 w-4" aria-hidden="true" />
                  {t('edit.autoAllLook', { look: t(`edit.look_${autoLook}`) })}
                </Button>
                <Button variant={autoNext ? 'primary' : 'secondary'} className={`rounded-none! border-l px-2! ${autoNext ? 'border-black/20' : 'border-slate-500/30'}`} disabled={processing} aria-label={t('edit.autoOptions')} aria-expanded={autoMenuOpen} aria-haspopup="true" onClick={() => setAutoMenuOpen(open => !open)}>
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
              {autoMenuOpen && (
                // The token and not `bg-slate-800`, which Space makes see-through.
                <div className={`absolute right-0 top-full z-30 w-full space-y-2 rounded-b-xl border border-t-0 p-3 shadow-2xl ${isDark ? 'border-slate-600 bg-(--color-slate-800)' : 'border-slate-300 bg-white'}`}>
                  <div className="space-y-1">
                    <p className={`text-xs font-medium ${quiet}`}>{t('edit.look')}</p>
                    <LookSwitch look={autoLook} onLook={pickAutoLook} disabled={processing} />
                  </div>
                  {methodChoice('auto-method', autoUses, pickAutoMethod)}
                  {noGraxpert}
                  {/* The gray fill is the menu's own color, so there it needs an edge to read as a button. */}
                  <Button variant={runNext ? 'primary' : 'secondary'} className={`w-full ${runNext ? '' : `ring-1 ring-inset ${isDark ? 'ring-slate-600' : 'ring-slate-300'}`}`} disabled={processing} onClick={() => { void runAuto(); }}>
                    {t('edit.autoRunLook', { look: t(`edit.look_${autoLook}`) })}
                  </Button>
                  <Link to={TOOL_SETTINGS} className={`block border-t pt-2 text-xs font-medium text-accent-500 hover:underline ${isDark ? 'border-slate-600' : 'border-slate-200'}`}>{t('edit.setUpTools')}</Link>
                </div>
              )}
            </div>
          )}
          <Button variant={exportNext && !runNext && step !== 'export' ? 'primary' : 'secondary'} aria-pressed={step === 'export'} disabled={locked} onClick={() => choose('export')}>
            <Download className="h-4 w-4" aria-hidden="true" />
            {t('edit.export')}
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain lg:grid lg:overflow-hidden lg:grid-cols-[13rem_minmax(0,1fr)_18rem] lg:grid-rows-[minmax(0,1fr)]">
        <nav aria-label={t('edit.steps')} className={`${panel} order-2 grid shrink-0 grid-cols-3 content-start gap-1 p-2 lg:order-none lg:flex lg:flex-col lg:overflow-y-auto lg:overscroll-contain lg:border-r`}>
          {steps.map(({ id, icon: Icon, on, summary }) => (
            <button
              key={id}
              type="button"
              aria-current={step === id ? 'step' : undefined}
              onClick={() => choose(id)}
              className={`flex min-w-0 flex-col items-center gap-1 rounded-xl p-1.5 text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 lg:flex-row lg:gap-2.5 lg:text-left ${
                step === id ? 'bg-accent-500/15' : isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'
              }`}
            >
              <span className="relative flex h-10 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-950 text-slate-500">
                {thumbs.data?.[id] ? <img src={thumbs.data[id]} alt="" className="h-full w-full object-cover" /> : <Icon className="h-4 w-4" aria-hidden="true" />}
              </span>
              <span className="min-w-0 max-w-full flex-1">
                <span className={`block truncate text-xs font-semibold lg:text-[13px] ${step === id ? 'text-accent-500' : isDark ? 'text-slate-100' : 'text-slate-800'}`}>{t(`edit.${id}`)}</span>
                <span className={`block truncate text-[11px] ${quiet}`}>{summary}</span>
              </span>
              <span className={`hidden h-1.5 w-1.5 shrink-0 rounded-full lg:block ${on ? 'bg-emerald-400' : isDark ? 'bg-slate-700' : 'bg-slate-300'}`} aria-hidden="true" />
            </button>
          ))}
        </nav>

        {/* On a narrow window the picture stays at the top and the tools scroll under it. */}
        <div className="sticky top-0 z-10 order-1 flex h-3/5 min-w-0 shrink-0 flex-col lg:static lg:order-none lg:h-auto lg:min-h-0">
          {/* Over the picture's own column, so it is centered on the picture at every window width. */}
          <div className={`${panel} flex flex-wrap items-center justify-center gap-2 border-b px-3 py-1.5`}>
            <ViewSwitch view={view} onView={setView} zoomer={zoomer} disabled={step === 'crop'} />
            {/* The slider is already a comparison, so the button is for the views that show one picture. */}
            {view === 'fit' && step !== 'crop' && <HoldToCompare label={t('edit.holdCompare')} onHold={holdOriginal} keyed size="md" />}
          </div>
          <div className="relative flex min-h-0 flex-1 flex-col">
          {autoMatching && (
            <div role="status" className={`${panel} absolute left-3 top-3 z-20 flex w-60 items-center gap-2 rounded-xl border p-3 text-sm shadow-lg`}>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t('edit.matchingCatalog')}
            </div>
          )}
          {autoRun && !preview.error && (
            <div role="status" className={`${panel} absolute left-3 top-3 z-20 w-60 space-y-2 rounded-xl border p-3 shadow-lg`}>
              <p className="text-sm font-semibold">{t('edit.autoRunning')}</p>
              <ul className="space-y-1.5">
                {/* A row is one request: the server answers once for all its steps, so they share one spinner. */}
                {autoRun.stages.map((stage, index) => {
                  const working = index === Math.max(autoRun.done - 1, 0);
                  const finished = index < autoRun.done - 1;
                  return (
                    <li key={stage.ids.join('-')} className={`flex items-start gap-2 text-sm ${finished || working ? '' : quiet}`}>
                      {finished ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                        : working ? <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                        : <span className="h-4 w-4 shrink-0" aria-hidden="true" />}
                      {stepNames.format(stage.ids.map(id => t(`edit.${id}`)))}
                    </li>
                  );
                })}
              </ul>
              <Button size="sm" variant="ghost" onClick={() => setAutoRun(null)}>{t('edit.autoStop')}</Button>
            </div>
          )}
          {preview.notRun && step !== 'crop' && (
            <div role="status" className={`${panel} absolute left-3 top-3 z-20 w-64 space-y-2 rounded-xl border p-3 shadow-lg`}>
              <p className="text-sm">{t('edit.toolNotRun', { tool: preview.notRun })}</p>
              <Button size="sm" variant="secondary" onClick={() => setStartTools(true)}>{t('edit.runTool', { tool: preview.notRun })}</Button>
            </div>
          )}
          <Canvas edit={edit} recipe={settled} preview={preview} startTools={startTools} view={view} zoomer={zoomer} original={original} without={without} holding={holding} onFocus={setFocus} crop={step === 'crop' ? { box, onChange: setDraft } : null} />
          </div>
        </div>

        <div className={`${panel} order-3 shrink-0 space-y-3 px-4 py-3 lg:order-none lg:flex lg:shrink lg:flex-col lg:overflow-y-auto lg:overscroll-contain lg:border-l`}>
          <HistogramPanel blob={preview.blob} />
          <section aria-label={t(`edit.${step}`)} className="shrink-0 space-y-3">
            <fieldset disabled={locked} className="min-w-0 space-y-3 disabled:[&_input]:cursor-not-allowed disabled:[&_input]:opacity-40">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{t(`edit.${step}`)}</h2>
              {resettable && (
                <Button variant="ghost" size="sm" disabled={!resettable.changes} onClick={resettable.reset}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('edit.reset')}
                </Button>
              )}
            </div>
            {step === 'crop' && (
              <>
                <p className={`text-xs ${quiet}`}>{t('edit.cropHint')}</p>
                {edit.autoRecipe.crop && (
                  <Button variant="secondary" size="sm" onClick={() => setDraft(boxOf(edit.autoRecipe.crop))}>
                    <Wand2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('edit.autoCrop')}
                  </Button>
                )}
                {(['left', 'right', 'top', 'bottom'] as const).map(side => (
                  <div key={side}>{slider(t(`edit.${side}`), trims[side], 0, 1 - SMALLEST, 0.005, percent(trims[side]), v => setTrim(side, v))}</div>
                ))}
                {draft && (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={applyCrop}>{t('edit.apply')}</Button>
                    <Button variant="secondary" size="sm" onClick={() => setDraft(null)}>{t('edit.cancel')}</Button>
                  </div>
                )}
              </>
            )}
            {step === 'background' && (
              <>
                {background && (
                  <div>
                    <span className="flex items-center gap-2 text-sm">
                      {preview.fetching || preview.waiting
                        ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t('edit.removingBackground')}</>
                        : notRunYet(usesGraxpert) ?? t('edit.backgroundRemoved')}
                    </span>
                  </div>
                )}
                {shownBackground && (
                  <>
                    {methodChoice('background-method', shownGraxpert ? 'graxpert' : 'native', method => changeBackground({ method }), t('edit.builtInNote'))}
                    {shownGraxpert && slider(t('edit.smoothing'), shownBackground.smoothing, 0, 1, 0.05, percent(shownBackground.smoothing), smoothing => changeBackground({ smoothing }))}
                    {noGraxpert}
                  </>
                )}
                {!background && (
                  <Button variant="secondary" size="sm" onClick={() => setRecipe({ ...recipe, background: shownBackground })}>
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('edit.removeBackground')}
                  </Button>
                )}
              </>
            )}
            {step === 'color' && (
              <>
                {color && (
                  <div>
                    <span className="flex items-center gap-2 text-sm">
                      {preview.fetching || preview.waiting
                        ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t('edit.removingBackground')}</>
                        : t('edit.colorsBalanced')}
                    </span>
                  </div>
                )}
                {check(t('edit.neutralSky'), colorChoice.neutralSky, neutralSky => { setColorChoice({ ...colorChoice, neutralSky }); if (color) setColor({ neutralSky }); }, t('edit.neutralSkyTip'))}
                {check(t('edit.starBalance'), colorChoice.starBalance, starBalance => { setColorChoice({ ...colorChoice, starBalance }); if (color) setColor({ starBalance }); }, t('edit.starBalanceTip'))}
                {check(t('edit.greenCast'), colorChoice.greenCast, greenCast => { setColorChoice({ ...colorChoice, greenCast }); if (color) setColor({ greenCast }); }, t('edit.greenCastTip'))}
                {check(t('edit.greenFull'), colorChoice.greenCast && colorChoice.greenFull, greenFull => { setColorChoice({ ...colorChoice, greenFull, greenCast: greenFull || colorChoice.greenCast }); if (color) setColor(greenFull ? { greenFull, greenCast: true } : { greenFull }); }, t('edit.greenFullTip'))}
                <p className={`text-xs ${quiet}`}>{t('edit.colorNote')}</p>
                {color?.catalog ? (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm">{t('edit.catalogMatched')}</span>
                    <Button variant="ghost" size="sm" onClick={() => setColor({ catalog: null })}>{t('edit.useStarBalance')}</Button>
                  </div>
                ) : (
                  <Tip text={t('edit.catalogTip')} className="flex">
                    <Button variant="secondary" size="sm" disabled={matching} onClick={() => { void matchNow(); }}>
                      {matching ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
                      {matching ? t('edit.matchingCatalog') : t('edit.matchCatalog')}
                    </Button>
                  </Tip>
                )}
                {matchFailed && <p role="status" className={`text-xs ${quiet}`}>{t(`edit.catalog.${matchFailed}`)}</p>}
                {!color && (
                  <Button variant="secondary" size="sm" disabled={!colorChoice.neutralSky && !colorChoice.starBalance && !colorChoice.greenCast} onClick={() => setColor(colorChoice)}>
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('edit.balanceColors')}
                  </Button>
                )}
              </>
            )}
            {step === 'sharpen' && (
              <>
                {sharpen && (
                  <div>
                    <span className="flex items-center gap-2 text-sm">
                      {preview.fetching || preview.waiting
                        ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t('edit.sharpening')}</>
                        : t('edit.sharpened')}
                    </span>
                  </div>
                )}
                {/* The object and the stars each have their own button, then their own slider. */}
                {(['objects', 'stars'] as const).map(part => {
                  const amount = sharpen?.[part] ?? 0;
                  return (
                    <div key={part} className="space-y-2">
                      {amount > 0
                        ? slider(t(part === 'objects' ? 'edit.sharpenObjectAmount' : 'edit.sharpenStarsAmount'), amount, 0, 1, 0.05, percent(amount),
                          v => setSharpen(part, v))
                        : (
                          <Button variant="secondary" size="sm" onClick={() => setSharpen(part, SHARPEN_START)}>
                            <Focus className="h-3.5 w-3.5" aria-hidden="true" />
                            {t(part === 'objects' ? 'edit.sharpenObject' : 'edit.sharpenStars')}
                          </Button>
                        )}
                    </div>
                  );
                })}
                <p className={`text-xs ${quiet}`}>{t('edit.sharpenNote')}</p>
              </>
            )}
            {step === 'denoise' && (
              <>
                {denoise && (
                  <div>
                    <span className="flex items-center gap-2 text-sm">
                      {preview.fetching || preview.waiting
                        ? <><Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />{t('edit.removingBackground')}</>
                        : notRunYet(denoisesWithGraxpert) ?? t('edit.noiseRemoved')}
                    </span>
                  </div>
                )}
                {shownDenoise && (
                  <>
                    {methodChoice('denoise-method', denoisesWithGraxpert ? 'graxpert' : 'native', method => changeDenoise({ method }), t('edit.denoiseNote'))}
                    {slider(t('edit.strength'), shownDenoise.strength, 0, 1, 0.05, percent(shownDenoise.strength), strength => changeDenoise({ strength }))}
                    {denoisesWithGraxpert && <p className={`text-xs ${quiet}`}>{t('edit.denoiseSlow')}</p>}
                    {noGraxpert}
                  </>
                )}
                {!denoise && (
                  <Button variant="secondary" size="sm" onClick={() => setRecipe({ ...recipe, denoise: shownDenoise })}>
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('edit.removeNoise')}
                  </Button>
                )}
              </>
            )}
            {step === 'stretch' && stretch && (
              <>
                <label className="block space-y-1">
                  <span className="text-sm">{t('edit.stretchFor')}</span>
                  <Select size="sm" value={profileOf(stretch)} onChange={e => pickProfile(e.target.value)}>
                    {[...Object.keys(edit.profiles), 'custom'].map(id => <option key={id} value={id}>{t(`edit.profile.${id}`)}</option>)}
                  </Select>
                </label>
                {slider(t('edit.faintDetail'), stretch.lift, 0, 1, 0.05, percent(stretch.lift), lift => setStretch({ lift }))}
                {slider(t('edit.brightCores'), stretch.shoulder, 0, 1, 0.05, percent(stretch.shoulder), shoulder => setStretch({ shoulder }))}
                {slider(t('edit.coreProtect'), stretch.coreProtect, 0, 1, 0.05, percent(stretch.coreProtect), coreProtect => setStretch({ coreProtect, coreCurve: stretch.coreCurve || stretch.coreProtect === 0 }))}
                {slider(t('edit.coreDetail'), stretch.coreDetail, 0, 1, 0.05, percent(stretch.coreDetail), coreDetail => setStretch({ coreDetail }))}
                {slider(t('edit.skyBrightness'), stretch.background, 0.02, 0.4, 0.005, percent(stretch.background), background => setStretch({ background }))}
                {slider(t('edit.blackPoint'), stretch.blackSigma, 0, 4, 0.1, stretch.blackSigma.toFixed(1), blackSigma => setStretch({ blackSigma }))}
                {edit.color && check(t('edit.linked'), stretch.linked, linked => setStretch({ linked }))}
                <Button variant="secondary" size="sm" onClick={() => setRecipe({ ...recipe, stretch: edit.autoRecipe.stretch && { ...edit.autoRecipe.stretch, linked: !!color } })}>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('edit.auto')}
                </Button>
              </>
            )}
            {step === 'stars' && (
              <>
                {edit.linear && edit.starnet && (
                  <fieldset className="space-y-2">
                    <legend className={`mb-1 text-xs font-medium ${quiet}`}>{t('edit.method')}</legend>
                    {(['starnet', 'native'] as const).map(method => (
                      <label key={method} className="flex items-center gap-2 text-sm">
                        <input type="radio" name="stars-method" className={RADIO} checked={starMethod === method} onChange={() => pickStarMethod(method)} />
                        {method === 'starnet' ? STARNET : t('edit.builtIn')}
                      </label>
                    ))}
                  </fieldset>
                )}
                {edit.linear && edit.starnet && starMethod === 'starnet' && (
                  <Tip text={t('edit.starsOwnTip')} className="flex">
                    <Checkbox checked={putBack !== null} onChange={on => setStars(on ? { putBack: 0.7, reduce: 0 } : { putBack: null })}>{t('edit.starsOwn')}</Checkbox>
                  </Tip>
                )}
                {edit.linear && edit.starnet && starMethod === 'native' && <p className={`text-xs ${quiet}`}>{t('edit.starsOwnNeedsStarnet')}</p>}
                {edit.linear && !edit.starnet && notFound(t('edit.noStarnet'))}
                {edit.linear && putBack !== null && slider(t('edit.starsOwnAmount'), putBack, 0, 1, 0.05, percent(putBack), value => setStars({ putBack: value }))}
                {/* Stars stretched on their own have Star brightness instead: two sliders that both dim the stars read as one undoing the other. An older edit with both keeps both. */}
                {edit.linear && (putBack === null || (recipe.stars?.reduce ?? 0) > 0) && slider(t('edit.reduceStars'), recipe.stars?.reduce ?? 0, 0, 1, 0.05, percent(recipe.stars?.reduce ?? 0), reduce => setStars({ reduce }))}
                {edit.color && slider(t('edit.starColor'), adjust.starColor, 0, 1, 0.05, percent(adjust.starColor), starColor => setAdjust({ starColor }))}
              </>
            )}
            {step === 'adjust' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <h3 className={`text-xs font-medium ${quiet}`}>{t('edit.light')}</h3>
                  {/* Sets the three sliders under this heading, and nothing else. */}
                  <Button variant="secondary" size="sm" disabled={adjustedByItself.isPending || preview.waiting} onClick={() => adjustedByItself.mutate()}>
                    {adjustedByItself.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
                    {t('edit.auto')}
                  </Button>
                </div>
                {adjustedByItself.isError && <p role="alert" className="text-sm text-red-500">{t('edit.previewFailed')}</p>}
                {slider(t('edit.brightness'), adjust.brightness, -1, 1, 0.02, signed(adjust.brightness), brightness => setAdjust({ brightness }), true)}
                {slider(t('edit.contrast'), adjust.contrast, -1, 1, 0.02, signed(adjust.contrast), contrast => setAdjust({ contrast }), true)}
                {edit.color && slider(t('edit.saturation'), adjust.saturation, 0, 2, 0.02, percent(adjust.saturation), saturation => setAdjust({ saturation }), true)}
                <h3 className={`border-t pt-3 text-xs font-medium ${edge} ${quiet}`}>{t('edit.detailSky')}</h3>
                {slider(t('edit.localContrast'), adjust.localContrast, 0, 1, 0.05, percent(adjust.localContrast), localContrast => setAdjust({ localContrast }))}
                {slider(t('edit.veil'), adjust.veil, 0, 1, 0.05, percent(adjust.veil), veil => setAdjust({ veil }))}
                {/* An older edit cut the sky to black (skyCut): moving the slider takes it to the gentler way. */}
                {slider(t('edit.skyCut'), skyShown, 0, 1, 0.05, percent(skyShown), skyDark => setAdjust({ skyDark, skyCut: 0 }))}
                {edit.color && slider(t('edit.gasColor'), adjust.gasColor, 0, 1, 0.05, percent(adjust.gasColor), gasColor => setAdjust({ gasColor }))}
              </>
            )}
            {step === 'export' && (
              <>
                <p className={`text-sm ${quiet}`}>{t('edit.exportNote')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant={justSaved || runNext ? 'secondary' : 'primary'} disabled={exported.isPending || preview.waiting} onClick={() => exported.mutate('jpeg')}>
                    {exported.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                    {t('edit.saveJpeg')}
                  </Button>
                  <Button variant="secondary" disabled={exported.isPending || preview.waiting} onClick={() => exported.mutate('png')}>{t('edit.savePng')}</Button>
                  <Button variant="secondary" disabled={exported.isPending || preview.waiting} onClick={() => exported.mutate('tiff')}>{t('edit.saveTiff')}</Button>
                </div>
                {exported.isSuccess && (
                  <div className={`space-y-2 rounded-xl border p-3 ${edge}`}>
                    <p role="status" className="flex items-start gap-2 text-sm break-all">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
                      {t('edit.saved', { name: exported.data.originalName })}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" variant={justSaved ? 'primary' : 'secondary'} onClick={() => { void navigate(`/object/${encodeURIComponent(edit.objectId)}?view=media&tab=processed`); }}>
                        {t('edit.viewOnObject', { name: edit.objectName })}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => { exported.reset(); choose('adjust'); }}>{t('edit.keepEditing')}</Button>
                    </div>
                  </div>
                )}
                {exported.isError && <p role="alert" className="text-sm text-red-500">{t('edit.exportFailed')}</p>}
                <BatchPanel objectId={edit.objectId} snapshots={snapshotList.data ?? []} quiet={quiet} />
              </>
            )}
            {without && !against && (
              <HoldToCompare label={step === 'stretch' ? t('edit.holdAutoStretch') : t('edit.holdWithout', { step: t(`edit.${step}`) })} onHold={holdStep} />
            )}
            </fieldset>
          </section>
          {step !== 'crop' && <Loupe edit={edit} recipe={settled} startTools={startTools} original={original} without={without} holding={holding} focus={focus} onFocus={setFocus} level={loupeLevel} onLevel={setLoupeLevel} />}
          {/* Snapshots keep the whole edit, not this step, so they sit at the foot of the column. */}
          {step !== 'crop' && (
            <div className="shrink-0 lg:mt-auto">
              <fieldset disabled={locked} className="min-w-0">
                <SnapshotsPanel imageId={edit.imageId} recipe={recipe} quiet={quiet} onRestore={restore} against={against} onAgainst={setAgainst} onHold={holdStep} />
              </fieldset>
            </div>
          )}
        </div>
      </div>
      <FactsBar edit={edit} />
      <LeaveProcessing
        active={processing || textOf(recipe) !== pictured}
        saving={exported.isPending}
        failed={exported.isError}
        onSave={done => exported.mutate('jpeg', { onSuccess: done })}
        onLeave={() => { void saveImageEdit(edit.imageId, recipe).catch(() => {}); }}
      />
      {confirmReset && (
        <ConfirmModal
          title={t('edit.resetConfirmTitle')}
          message={t('edit.resetConfirm')}
          confirmLabel={t('edit.resetAll')}
          onConfirm={() => { setConfirmReset(false); setDraft(null); setRecipe(untouched(edit, null)); }}
          onCancel={() => setConfirmReset(false)}
        />
      )}
    </div>
  );
}
