import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Checkbox } from '../components/ui/Checkbox';
import { Link, useLocation, useParams } from 'react-router-dom';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, Crop, Download, Eraser, Loader2, Palette, RotateCcw, SlidersHorizontal, Sparkles, Waves, Wand2 } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { Button } from '../components/ui/Button';
import { Canvas, type View } from '../components/processing/Canvas';
import { untouched, withoutStep, type Before, type Holding } from '../components/processing/compare';
import { HoldToCompare } from '../components/processing/HoldToCompare';
import { FactsBar } from '../components/processing/FactsBar';
import { HistogramPanel } from '../components/processing/HistogramPanel';
import { Loupe } from '../components/processing/Loupe';
import type { Spot } from '../components/processing/region';
import { ViewSwitch } from '../components/processing/ViewSwitch';
import { useSettled } from '../components/processing/useSettled';
import { useZoom } from '../components/processing/useZoom';
import { usePreview } from '../components/processing/usePreview';
import { exportImageEdit, getImageEdit, getStageThumbs, previewImageEdit, saveImageEdit, type ImageEdit, type Recipe } from '../lib/api/imageEdits';
import { PROJECTS_QUERY_KEY } from '../lib/api/projects';
import { finishedAdjust } from '../lib/finishedAdjust';
import { pixelsOfBlob } from '../lib/histogram';
import type { CropBox } from '../lib/cropBox';
import { rangeStyle } from '../lib/rangeStyle';

type Step = 'crop' | 'background' | 'color' | 'denoise' | 'stretch' | 'adjust' | 'export';

const PREVIEW_SIZE = 1400;
/** A program's name is the same in every language. */
const GRAXPERT = 'GraXpert';
/** The smallest share of a side the server keeps. */
const SMALLEST = 0.05;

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
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const back = (useLocation().state as { back?: string } | null)?.back ?? '/projects';
  const edit = useQuery({ queryKey: ['image-edit', imageId], queryFn: () => getImageEdit(imageId), enabled: isAdmin, retry: false, gcTime: 0 });

  const backLink = (
    <Link to={back} className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium hover:text-accent-500 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      {t('edit.back')}
    </Link>
  );
  if (edit.data && isAdmin) return <Editor key={imageId} edit={edit.data} backLink={backLink} />;
  return (
    <div className="mx-auto max-w-[112.5rem] space-y-3 px-4 py-8 sm:px-6 lg:px-8">
      {backLink}
      {!isAdmin ? <p className="text-sm">{t('edit.adminOnly')}</p>
        : edit.isLoading ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
        : <p role="alert" className={`text-sm ${isDark ? 'text-red-400' : 'text-red-700'}`}>{t('edit.cannotOpen')}</p>}
    </div>
  );
}

function Editor({ edit, backLink }: { edit: ImageEdit; backLink: ReactNode }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [recipe, setRecipe] = useState<Recipe>(edit.recipe);
  const [step, setStep] = useState<Step>(edit.linear ? 'stretch' : 'adjust');
  const [view, setView] = useState<View>('compare');
  const [holding, setHolding] = useState<Holding>(null);
  // A button ends only its own press: pressing one takes the focus from the other, which then lets go.
  const holdOriginal = useCallback((on: boolean) => setHolding(now => on ? 'original' : now === 'original' ? null : now), []);
  const holdStep = useCallback((on: boolean) => setHolding(now => on ? 'step' : now === 'step' ? null : now), []);
  const [focus, setFocus] = useState<Spot>({ x: 0.5, y: 0.5 });
  const [loupeLevel, setLoupeLevel] = useState(1);
  /** The box being drawn, before Apply. */
  const [draft, setDraft] = useState<CropBox | null>(null);
  const settled = useSettled(recipe, 250);
  const preview = usePreview(edit.imageId, settled, PREVIEW_SIZE);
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
  const opened = useRef(edit.recipe);
  useEffect(() => {
    if (settled !== opened.current) void saveImageEdit(edit.imageId, settled).catch(() => {});
  }, [edit.imageId, settled]);

  const exported = useMutation({
    mutationFn: (format: 'jpeg' | 'tiff') => exportImageEdit(edit.imageId, recipe, format),
    onSuccess: () => {
      for (const key of ['processedImages', 'processed-images-all', 'all-library-images', 'object-media']) void queryClient.invalidateQueries({ queryKey: [key] });
      void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
    },
  });

  // Measured on the picture as it is with Adjust left alone, at full preview size so the grain is not averaged away.
  const adjustedByItself = useMutation({
    mutationFn: async () => {
      const blob = await previewImageEdit(edit.imageId, { ...recipe, adjust: edit.autoRecipe.adjust }, PREVIEW_SIZE);
      const pixels = blob && await pixelsOfBlob(blob, PREVIEW_SIZE);
      return pixels ? finishedAdjust(pixels, edit.color) : null;
    },
    onSuccess: next => { if (next) setRecipe(now => ({ ...now, adjust: next })); },
  });

  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const edge = isDark ? 'border-slate-800' : 'border-slate-200';
  const panel = `${edge} ${isDark ? 'bg-slate-900' : 'bg-white'}`;
  const { stretch, adjust, background, color, denoise, crop } = recipe;
  const percent = (v: number) => `${Math.round(v * 100)}%`;
  const signed = (v: number) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;
  const usesGraxpert = background?.method === 'graxpert' && edit.graxpert;
  const denoisesWithGraxpert = denoise?.method === 'graxpert' && edit.graxpert;
  const adjusted = adjust.brightness !== 0 || adjust.contrast !== 0 || adjust.saturation !== 1;
  const kept = crop ? (1 - crop.left - crop.right) * (1 - crop.top - crop.bottom) : 1;

  const steps: { id: Exclude<Step, 'export'>; icon: typeof Crop; on: boolean; summary: string }[] = [
    { id: 'crop', icon: Crop, on: !!crop, summary: crop ? t('edit.sumTrimmed', { percent: Math.round((1 - kept) * 100) }) : t('edit.wholePicture') },
    ...(edit.linear ? [{ id: 'background' as const, icon: Eraser, on: !!background, summary: !background ? t('edit.sumOff') : usesGraxpert ? GRAXPERT : t('edit.builtIn') }] : []),
    ...(edit.linear && edit.color ? [{ id: 'color' as const, icon: Palette, on: !!color, summary: color ? t('edit.sumBalanced') : t('edit.sumOff') }] : []),
    ...(edit.linear ? [
      { id: 'denoise' as const, icon: Waves, on: !!denoise, summary: denoise ? `${denoisesWithGraxpert ? GRAXPERT : t('edit.builtIn')}, ${percent(denoise.strength)}` : t('edit.sumOff') },
      { id: 'stretch' as const, icon: Wand2, on: !!stretch, summary: stretch ? t('edit.sumSky', { percent: Math.round(stretch.background * 100) }) : t('edit.sumOff') },
    ] : []),
    { id: 'adjust', icon: SlidersHorizontal, on: adjusted, summary: adjusted ? t('edit.sumChanged') : t('edit.sumUnchanged') },
  ];

  const original: Before = { recipe: untouched(edit, settled.crop), label: t('edit.original'), alt: t('edit.originalAlt', { name: edit.name }) };
  // The current step alone left out, when it changes anything.
  const left = step === 'crop' || step === 'export' ? null : withoutStep(settled, step, edit.autoRecipe);
  let without: Before | null = null;
  if (left) {
    const label = step === 'stretch' ? t('edit.autoStretch') : t('edit.without', { step: t(`edit.${step}`) });
    without = { recipe: left, label, alt: step === 'stretch' ? `${label} ${edit.name}` : t('edit.withoutAlt', { name: edit.name, step: t(`edit.${step}`) }) };
  }

  const choose = (next: Step) => { setDraft(null); if (next === 'crop') zoomer.fit(); setStep(next); };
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
  const check = (label: string, checked: boolean, set: (on: boolean) => void) => (
    <Checkbox checked={checked} onChange={set}>{label}</Checkbox>
  );

  const box = draft ?? boxOf(crop);
  const trims = { left: Math.min(box.x1, box.x2), right: 1 - Math.max(box.x1, box.x2), top: Math.min(box.y1, box.y2), bottom: 1 - Math.max(box.y1, box.y2) };
  const setTrim = (side: keyof typeof trims, value: number) => {
    const next = { ...trims, [side]: value };
    const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' } as const;
    next[side] = Math.min(value, 1 - SMALLEST - next[opposite[side]]);
    setDraft({ x1: next.left, y1: next.top, x2: 1 - next.right, y2: 1 - next.bottom });
  };
  const applyCrop = () => {
    setRecipe({ ...recipe, crop: cropOf(box) });
    choose(edit.linear ? 'background' : 'adjust');
  };

  // GraXpert when it was asked for and is there, else the built-in way, with a link to where it is set up.
  const methodChoice = (name: string, chosen: 'graxpert' | 'native', pick: (method: 'graxpert' | 'native') => void) => (
    <fieldset className="space-y-2">
      <legend className={`mb-1 text-xs font-medium ${quiet}`}>{t('edit.method')}</legend>
      {(['graxpert', 'native'] as const).map(method => (
        <label key={method} className={`flex items-center gap-2 text-sm ${method === 'graxpert' && !edit.graxpert ? 'opacity-50' : ''}`}>
          <input type="radio" name={name} className="accent-accent-500" disabled={method === 'graxpert' && !edit.graxpert} checked={chosen === method} onChange={() => pick(method)} />
          {method === 'graxpert' ? GRAXPERT : t('edit.builtIn')}
        </label>
      ))}
    </fieldset>
  );
  const noGraxpert = !edit.graxpert && (
    <p className={`text-xs ${quiet}`}>
      {t('edit.noGraxpert')}{' '}
      <Link to="/settings?tab=library&section=processing" className="font-medium text-accent-500 hover:underline">{t('edit.openSettings')}</Link>
    </p>
  );
  // With the colors calibrated, the stretch treats them as one; without, each gets its own curve, which hides a cast.
  const setColor = (change: Partial<NonNullable<Recipe['color']>> | null) => {
    const next = change && { neutralSky: true, starBalance: true, ...color, ...change };
    const on = !!next && (next.neutralSky || next.starBalance);
    setRecipe({ ...recipe, color: on ? next : null, stretch: stretch && { ...stretch, linked: on } });
  };
  const setStretch = (change: Partial<NonNullable<Recipe['stretch']>>) => stretch && setRecipe({ ...recipe, stretch: { ...stretch, ...change } });
  const setAdjust = (change: Partial<Recipe['adjust']>) => setRecipe({ ...recipe, adjust: { ...adjust, ...change } });

  return (
    // One window-high workspace: tools at the top, panels down both sides, the picture taking everything between.
    <div className="flex flex-col lg:h-[calc(100dvh-65px)] lg:min-h-[36rem]">
      <header className={`${panel} flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2`}>
        <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
          {backLink}
          <div className="min-w-0">
            <h1 className={`truncate font-display text-xl font-bold leading-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{edit.objectName}</h1>
            <p className={`truncate text-xs ${quiet}`} title={edit.name}>{edit.name}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ViewSwitch view={view} onView={setView} zoomer={zoomer} disabled={step === 'crop'} />
          {/* The slider is already a comparison, so the button is for the views that show one picture. */}
          {view === 'fit' && step !== 'crop' && <HoldToCompare label={t('edit.holdCompare')} onHold={holdOriginal} keyed />}
        </div>
        <div className="flex flex-1 basis-64 flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => { setDraft(null); setRecipe({ ...edit.autoRecipe, denoise: null }); }}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            {t('edit.reset')}
          </Button>
          <Button variant="secondary" size="sm" aria-pressed={step === 'export'} onClick={() => choose('export')}>
            <Download className="h-4 w-4" aria-hidden="true" />
            {t('edit.export')}
          </Button>
          {edit.linear && (
            // Every recommended step at once. What was set under Adjust is left as it is.
            <Button size="sm" onClick={() => { setDraft(null); setRecipe({ ...edit.autoRecipe, adjust }); }}>
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {t('edit.autoAll')}
            </Button>
          )}
        </div>
      </header>

      <div className="grid lg:min-h-0 lg:flex-1 lg:grid-cols-[13rem_minmax(0,1fr)_18rem] lg:grid-rows-[minmax(0,1fr)]">
        <nav aria-label={t('edit.steps')} className={`${panel} order-2 grid grid-cols-3 content-start gap-1 p-2 lg:order-none lg:flex lg:flex-col lg:overflow-y-auto lg:border-r`}>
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

        <div className="order-1 flex min-w-0 flex-col lg:order-none lg:min-h-0">
          <Canvas edit={edit} recipe={settled} preview={preview} view={view} zoomer={zoomer} original={original} without={without} holding={holding} onFocus={setFocus} crop={step === 'crop' ? { box, onChange: setDraft } : null} />
        </div>

        <div className={`${panel} order-3 space-y-3 px-4 py-3 lg:order-none lg:flex lg:flex-col lg:overflow-y-auto lg:border-l`}>
          <HistogramPanel blob={preview.blob} />
          <section aria-label={t(`edit.${step}`)} className="shrink-0 space-y-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{t(`edit.${step}`)}</h2>
            {step === 'crop' && (
              <>
                <p className={`text-xs ${quiet}`}>{t('edit.cropHint')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={!draft} onClick={applyCrop}>{t('edit.apply')}</Button>
                  <Button variant="secondary" size="sm" disabled={!draft} onClick={() => setDraft(null)}>{t('edit.cancel')}</Button>
                  <Button variant="ghost" size="sm" disabled={!crop && !draft} onClick={() => { setDraft(null); setRecipe({ ...recipe, crop: null }); }}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('edit.wholePicture')}
                  </Button>
                </div>
                {(['left', 'right', 'top', 'bottom'] as const).map(side => (
                  <div key={side}>{slider(t(`edit.${side}`), trims[side], 0, 1 - SMALLEST, 0.005, percent(trims[side]), v => setTrim(side, v))}</div>
                ))}
              </>
            )}
            {step === 'background' && (
              <>
                {check(t('edit.removeBackground'), !!background, on => setRecipe({ ...recipe, background: on ? edit.autoRecipe.background : null }))}
                {background && (
                  <>
                    {methodChoice('background-method', usesGraxpert ? 'graxpert' : 'native', method => setRecipe({ ...recipe, background: { ...background, method } }))}
                    {usesGraxpert
                      ? slider(t('edit.smoothing'), background.smoothing, 0, 1, 0.05, percent(background.smoothing), smoothing => setRecipe({ ...recipe, background: { ...background, smoothing } }))
                      : <p className={`text-xs ${quiet}`}>{t('edit.builtInNote')}</p>}
                    {noGraxpert}
                  </>
                )}
              </>
            )}
            {step === 'color' && (
              <>
                {check(t('edit.neutralSky'), !!color?.neutralSky, neutralSky => setColor({ neutralSky }))}
                {check(t('edit.starBalance'), !!color?.starBalance, starBalance => setColor({ starBalance }))}
                <p className={`text-xs ${quiet}`}>{t('edit.colorNote')}</p>
              </>
            )}
            {step === 'denoise' && (
              <>
                {check(t('edit.removeNoise'), !!denoise, on => setRecipe({ ...recipe, denoise: on ? edit.autoRecipe.denoise : null }))}
                {denoise && (
                  <>
                    {methodChoice('denoise-method', denoisesWithGraxpert ? 'graxpert' : 'native', method => setRecipe({ ...recipe, denoise: { ...denoise, method } }))}
                    {slider(t('edit.strength'), denoise.strength, 0, 1, 0.05, percent(denoise.strength), strength => setRecipe({ ...recipe, denoise: { ...denoise, strength } }))}
                    <p className={`text-xs ${quiet}`}>{denoisesWithGraxpert ? t('edit.denoiseSlow') : t('edit.denoiseNote')}</p>
                    {noGraxpert}
                  </>
                )}
              </>
            )}
            {step === 'stretch' && stretch && (
              <>
                {slider(t('edit.skyBrightness'), stretch.background, 0.02, 0.4, 0.005, percent(stretch.background), background => setStretch({ background }))}
                {slider(t('edit.blackPoint'), stretch.blackSigma, 0, 4, 0.1, stretch.blackSigma.toFixed(1), blackSigma => setStretch({ blackSigma }))}
                {edit.color && check(t('edit.linked'), stretch.linked, linked => setStretch({ linked }))}
                <Button variant="secondary" size="sm" onClick={() => setRecipe({ ...recipe, stretch: edit.autoRecipe.stretch })}>
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('edit.auto')}
                </Button>
              </>
            )}
            {step === 'adjust' && (
              <>
                {slider(t('edit.brightness'), adjust.brightness, -1, 1, 0.02, signed(adjust.brightness), brightness => setAdjust({ brightness }), true)}
                {slider(t('edit.contrast'), adjust.contrast, -1, 1, 0.02, signed(adjust.contrast), contrast => setAdjust({ contrast }), true)}
                {edit.color && slider(t('edit.saturation'), adjust.saturation, 0, 2, 0.02, percent(adjust.saturation), saturation => setAdjust({ saturation }), true)}
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" disabled={adjustedByItself.isPending || preview.waiting} onClick={() => adjustedByItself.mutate()}>
                    {adjustedByItself.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
                    {t('edit.auto')}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setRecipe({ ...recipe, adjust: edit.autoRecipe.adjust })}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('edit.reset')}
                  </Button>
                </div>
                {adjustedByItself.isError && <p role="alert" className="text-sm text-red-500">{t('edit.previewFailed')}</p>}
              </>
            )}
            {step === 'export' && (
              <>
                <p className={`text-sm ${quiet}`}>{t('edit.exportNote')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={exported.isPending || preview.waiting} onClick={() => exported.mutate('jpeg')}>
                    {exported.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                    {t('edit.saveJpeg')}
                  </Button>
                  <Button variant="secondary" disabled={exported.isPending || preview.waiting} onClick={() => exported.mutate('tiff')}>{t('edit.saveTiff')}</Button>
                </div>
                {exported.isSuccess && <p role="status" className="text-sm text-emerald-500">{t('edit.saved', { name: exported.data.originalName })}</p>}
                {exported.isError && <p role="alert" className="text-sm text-red-500">{t('edit.exportFailed')}</p>}
              </>
            )}
            {without && (
              <HoldToCompare label={step === 'stretch' ? t('edit.holdAutoStretch') : t('edit.holdWithout', { step: t(`edit.${step}`) })} onHold={holdStep} />
            )}
          </section>
          {step !== 'crop' && zoomer.zoom.scale === 1 && <Loupe edit={edit} recipe={settled} original={original} without={without} holding={holding} focus={focus} onFocus={setFocus} level={loupeLevel} onLevel={setLoupeLevel} />}
        </div>
      </div>
      <FactsBar edit={edit} />
    </div>
  );
}
