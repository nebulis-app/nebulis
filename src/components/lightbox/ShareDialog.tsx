/**
 * Share a finished picture in one of four layouts, at the size its destination wants. Drawn in the browser
 * (`pictureShareRender.ts`) from the same rules the Mac app uses (`pictureShareLayout.ts`).
 */
import { useDeferredValue, useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Download, Loader2, Share2, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Checkbox';
import { Select } from '../ui/Select';
import { getInputClass, getLabelClass } from '../ui/formClasses';
import { useTheme } from '../../hooks/useTheme';
import { formatNumber } from '../../lib/formatLocale';
import { canvasToBlob } from '../../lib/catalogWallPoster';
import { SHARE_LAYOUTS, SHARE_SIZES, coverCrop, type ShareLayout } from '../../lib/pictureShareLayout';
import {
  SHARE_FACTS, buildShareCard, isOriginalFile, layoutOf, readShareOptions, saveShareOptions, shareCardText, shareFileName,
  type ShareCard, type ShareFact, type ShareOptions, type ShareWords,
} from '../../lib/pictureShareCard';
import { cardGeometry, loadShareFonts, renderShareCard, shareCardJpeg } from '../../lib/pictureShareRender';
import { withoutPlace } from '../../lib/pictureLocation';
import type { SharedPicture } from '../../lib/pictureShareFacts';
import { useSharedPicture, type LoadedPicture } from './useSharedPicture';
import { useShareWords } from './useShareWords';
import { PublishGuide } from './PublishGuide';

const CENTER = { x: 0.5, y: 0.5 };

/** Keeps the card's identity while its content is the same: the words are put together afresh on every render, and drawing follows identity. */
function useSameCard(card: ShareCard): ShareCard {
  const [kept, setKept] = useState(card);
  if (kept === card || JSON.stringify(kept) === JSON.stringify(card)) return kept;
  setKept(card);
  return card;
}

/** Draws the card into the canvas it returns, whenever the card changes. */
function CardCanvas({ card, loaded, maxPixel, className, label, ...handlers }: {
  card: ShareCard; loaded: LoadedPicture; maxPixel: number; className: string; label?: string;
} & Pick<React.DOMAttributes<HTMLCanvasElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'>) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const drawn = renderShareCard(card, loaded.small, loaded.size, maxPixel);
    canvas.width = drawn.width;
    canvas.height = drawn.height;
    canvas.getContext('2d')?.drawImage(drawn, 0, 0);
  }, [card, loaded, maxPixel]);
  return <canvas ref={ref} className={className} {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} {...handlers} />;
}

function save(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
}

/** Most servers are reached over plain http on the home network, where browsers offer no clipboard of their own. */
async function copyText(text: string, near: HTMLElement | null): Promise<void> {
  if (navigator.clipboard) return navigator.clipboard.writeText(text);
  const area = document.createElement('textarea');
  area.value = text;
  area.className = 'sr-only';
  (near ?? document.body).append(area);
  area.select();
  const ok = document.execCommand('copy');
  area.remove();
  if (!ok) throw new Error('The browser refused to copy');
}

export function ShareDialog({ picture, onClose }: { picture: SharedPicture; onClose: () => void }) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const { loaded, failed } = useSharedPicture(picture);
  const { words: known, pending } = useShareWords(picture);
  const [edits, setEdits] = useState<{ title?: string; subtitle?: string; facts: ShareWords['facts'] }>({ facts: {} });
  const [options, setOptions] = useState(readShareOptions);
  const [focus, setFocus] = useState(CENTER);
  const [fontsReady, setFontsReady] = useState(false);
  const [output, setOutput] = useState<{ card: ShareCard; keepsPlace: boolean; blob: Blob } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [copying, setCopying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<'picture' | 'publish'>('picture');
  const drag = useRef<{ x: number; y: number; focus: typeof CENTER } | null>(null);
  const footer = useRef<HTMLDivElement>(null);

  useEffect(() => { void loadShareFonts().then(() => setFontsReady(true)); }, []);

  const words: ShareWords = { title: edits.title ?? known.title, subtitle: edits.subtitle ?? known.subtitle, facts: { ...known.facts, ...edits.facts } };
  const drawnLabels: Record<ShareFact, string> = {
    integration: t('shareDialog.facts.integration'), frames: t('shareDialog.facts.frames'), filter: t('shareDialog.facts.filter'),
    telescope: t('shareDialog.facts.telescope'), date: t('shareDialog.facts.date'), place: t('shareDialog.facts.place'), author: t('shareDialog.by'),
  };
  const card = useSameCard(buildShareCard(words, options, drawnLabels, focus));
  const slowCard = useDeferredValue(card);
  const layout = layoutOf(options);
  // Many telescopes write where they stood into the file, so the place comes out of it unless it was asked for.
  const keepsPlace = options.shown.includes('place');
  const source = loaded && fontsReady ? loaded : null;

  const change = (next: Partial<ShareOptions>) => {
    const all = { ...options, ...next };
    setOptions(all);
    saveShareOptions(all);
    if (next.size) setFocus(CENTER);
  };

  // The finished file is made as soon as the choices settle: a browser lets a share run only straight from the click,
  // so there is no time to draw it then.
  useEffect(() => {
    // Not before the details are in, or a quick click would share a picture without them.
    if (!source || pending) return;
    let canceled = false;
    const timer = window.setTimeout(() => {
      const drawn = () => shareCardJpeg(card, source.full, source.size);
      // A drawn picture holds no place, so it stands in for a file whose place could not be taken out.
      (!isOriginalFile(card) ? drawn() : keepsPlace ? Promise.resolve(source.blob) : withoutPlace(source.blob).catch(drawn))
        .then(blob => { if (!canceled) setOutput({ card, keepsPlace, blob }); })
        .catch(() => { if (!canceled) setNotice({ ok: false, text: t('shareDialog.failed') }); });
    }, 350);
    return () => { canceled = true; window.clearTimeout(timer); };
  }, [card, keepsPlace, source, pending, t]);
  const ready = output?.card === card && output.keepsPlace === keepsPlace ? output.blob : null;

  const name = isOriginalFile(card)
    ? (/\.(jpe?g|png)$/i.test(picture.fileName) ? picture.fileName : `${picture.fileName.replace(/\.[a-z0-9]+$/i, '')}.jpg`)
    : shareFileName(card, picture.fileName, t(`shareDialog.layouts.${card.layout}`));

  const g = source ? cardGeometry(card, source.size) : null;
  const crop = source && g ? coverCrop(source.size, g.picture, focus) : null;
  const slack = source && crop ? { x: source.size.width - crop.width, y: source.size.height - crop.height } : { x: 0, y: 0 };
  // A picture that fills a frame overhangs it one way at most.
  const axis = slack.x > 1 ? 'x' : slack.y > 1 ? 'y' : null;
  const enlarged = !!g && !!crop && g.picture.width / crop.width > 1.5;

  const onPointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!axis) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, focus };
  };
  const onPointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const from = drag.current;
    if (!from || !g || !crop) return;
    // Screen pixels to pixels of the source: the preview's own scale, then the picture's scale inside the card.
    const per = (g.canvas.width / e.currentTarget.clientWidth) * (crop.width / g.picture.width);
    const moved = (start: number, by: number, room: number) => (room > 1 ? Math.min(1, Math.max(0, start - (by * per) / room)) : start);
    setFocus({ x: moved(from.focus.x, e.clientX - from.x, slack.x), y: moved(from.focus.y, e.clientY - from.y, slack.y) });
  };
  const endDrag = () => { drag.current = null; };

  const saveBlob = (blob: Blob, as: string) => {
    const url = URL.createObjectURL(blob);
    save(url, as);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const download = async () => {
    if (!ready) return;
    if (!isOriginalFile(card)) { saveBlob(ready, name); return; }
    if (keepsPlace) { save(picture.originalUrl, picture.fileName); return; }
    setSaving(true);
    try {
      const res = await fetch(picture.originalUrl);
      if (!res.ok) throw new Error(`The picture's file answered ${res.status}`);
      saveBlob(await withoutPlace(await res.blob()), picture.fileName);
    } catch {
      setNotice({ ok: false, text: t('shareDialog.failed') });
    } finally {
      setSaving(false);
    }
  };

  const share = async () => {
    if (!ready) return;
    try {
      await navigator.share({ files: [new File([ready], name, { type: ready.type || 'image/jpeg' })], title: card.title });
    } catch (err) {
      // Closing the share sheet is not an error.
      if (!(err instanceof DOMException && err.name === 'AbortError')) setNotice({ ok: false, text: t('imageViewer.shareFailed') });
    }
  };

  const copyPicture = async () => {
    if (!source) return;
    setCopying(true);
    try {
      // The clipboard takes PNG only, and Safari wants the promise itself, made inside the click.
      const png = canvasToBlob(renderShareCard(card, source.full, source.size), 'image/png');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      setNotice({ ok: true, text: t('imageViewer.copiedImage') });
    } catch {
      setNotice({ ok: false, text: t('shareDialog.copyFailed') });
    } finally {
      setCopying(false);
    }
  };

  // AstroBin and Reddit want the picture's own file, never with the place in it.
  const downloadOriginal = async () => {
    setSaving(true);
    try {
      const res = await fetch(picture.originalUrl);
      if (!res.ok) throw new Error(`The picture's file answered ${res.status}`);
      saveBlob(await withoutPlace(await res.blob()), picture.fileName);
    } catch {
      setNotice({ ok: false, text: t('shareDialog.failed') });
    } finally {
      setSaving(false);
    }
  };

  const copyGuideText = (text: string, done: string) => {
    copyText(text, footer.current).then(
      () => setNotice({ ok: true, text: done }),
      () => setNotice({ ok: false, text: t('shareDialog.copyFailed') }),
    );
  };

  const copyDetails = () => {
    copyText(shareCardText(card), footer.current).then(
      () => setNotice({ ok: true, text: t('shareDialog.detailsCopied') }),
      () => setNotice({ ok: false, text: t('shareDialog.copyFailed') }),
    );
  };

  const canShare = typeof navigator.canShare === 'function' && navigator.canShare({ files: [new File([], 'a.jpg', { type: 'image/jpeg' })] });
  const canCopyPicture = typeof ClipboardItem === 'function' && !!navigator.clipboard;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const line = isDark ? 'border-slate-800' : 'border-slate-200';
  const input = getInputClass(isDark);

  const setFact = (fact: ShareFact, value: string) => setEdits(e => ({ ...e, facts: { ...e.facts, [fact]: value } }));
  const toggleFact = (fact: ShareFact, on: boolean) =>
    change({ shown: on ? [...options.shown, fact] : options.shown.filter(f => f !== fact) });

  const row = (label: string, on: boolean, onToggle: (v: boolean) => void, value: string, onEdit: (v: string) => void) => (
    <div key={label} className="flex items-center gap-2">
      <Checkbox checked={on} onChange={onToggle} className="w-32 shrink-0">{label}</Checkbox>
      <input value={value} onChange={e => onEdit(e.target.value)} disabled={!on} aria-label={label} maxLength={80} className={`${input} min-w-0 !py-1.5 disabled:opacity-50`} />
    </div>
  );

  const pickLayout = (next: ShareLayout) => change({ layouts: { ...options.layouts, [options.size]: next } });

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('shareDialog.title')}
      hideTitle
      mobileSheet
      focusOnOpen="dialog"
      className={`flex max-h-[95dvh] w-full max-w-5xl flex-col overflow-hidden rounded-t-3xl ring-1 sm:rounded-3xl ${isDark ? 'bg-slate-900 text-slate-100 ring-slate-800' : 'bg-white text-slate-900 ring-slate-200'}`}
    >
      <div className={`flex items-center justify-between border-b px-5 py-3 ${line}`}>
        <div className="flex items-center gap-4">
          <h2 className="font-display text-lg font-semibold">{t('shareDialog.title')}</h2>
          <div role="tablist" aria-label={t('publishGuide.modes')} className={`flex rounded-xl p-0.5 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
            {(['picture', 'publish'] as const).map(each => (
              <button key={each} type="button" role="tab" aria-selected={mode === each} onClick={() => setMode(each)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold ${mode === each ? (isDark ? 'bg-slate-950 text-slate-100' : 'bg-white text-slate-900 shadow-sm') : muted}`}>
                {t(`publishGuide.mode.${each}`)}
              </button>
            ))}
          </div>
        </div>
        <Button variant="ghost" size="sm" onClick={onClose} aria-label={t('shareDialog.close')} className="!px-2"><X className="h-4 w-4" /></Button>
      </div>

      {mode === 'publish' ? (
        <PublishGuide picture={picture} onDownloadPicture={() => void downloadOriginal()} copy={copyGuideText} saving={saving} />
      ) : (
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-5 md:grid md:content-start md:grid-cols-[6.5rem_minmax(0,1fr)_19rem]">
        <div role="group" aria-label={t('shareDialog.layout')} className="order-2 flex shrink-0 justify-between gap-1 md:order-1 md:justify-start md:gap-3 md:flex-col">
          {SHARE_LAYOUTS.map(each => {
            const on = each === layout;
            return (
              <button
                key={each}
                type="button"
                aria-pressed={on}
                onClick={() => pickLayout(each)}
                className={`flex w-20 shrink-0 flex-col items-center gap-1.5 rounded-xl p-2 text-xs font-medium outline-none ring-inset transition-colors focus-visible:ring-2 focus-visible:ring-accent-500 md:w-full ${
                  on ? (isDark ? 'bg-slate-800 text-slate-100 ring-2 ring-slate-100' : 'bg-slate-100 text-slate-900 ring-2 ring-slate-800')
                    : (isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100')
                }`}
              >
                <span className="flex h-16 w-full items-center justify-center">
                  {source && <CardCanvas card={{ ...slowCard, layout: each }} loaded={source} maxPixel={200} className="max-h-full max-w-full" />}
                </span>
                {t(`shareDialog.layouts.${each}`)}
              </button>
            );
          })}
        </div>

        <div className="order-1 flex min-h-48 shrink-0 items-start justify-center md:order-2">
          {source ? (
            <CardCanvas
              card={card}
              loaded={source}
              maxPixel={1200}
              label={t('shareDialog.previewAlt')}
              className={`max-h-[45dvh] max-w-full shadow-lg md:max-h-[62dvh] ${axis ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            />
          ) : failed ? (
            <p role="alert" className={`py-16 text-center text-sm ${muted}`}>{t('shareDialog.cannotOpen')}</p>
          ) : (
            <Loader2 aria-label={t('shareDialog.preparing')} className={`my-16 h-6 w-6 animate-spin ${muted}`} />
          )}
        </div>

        <div className="order-3 flex shrink-0 flex-col gap-4">
          <div>
            <label htmlFor="share-size" className={getLabelClass(isDark)}>{t('shareDialog.size')}</label>
            <Select id="share-size" value={options.size} onChange={e => { const next = SHARE_SIZES.find(s => s === e.target.value); if (next) change({ size: next }); }}>
              {SHARE_SIZES.map(s => <option key={s} value={s}>{t(`shareDialog.sizes.${s}`)}</option>)}
            </Select>
            <p className={`mt-1.5 min-h-4 text-xs ${muted}`}>
              {g && t('shareDialog.pixels', { width: formatNumber(g.canvas.width), height: formatNumber(g.canvas.height) })}
              {enlarged && ` ${t('shareDialog.enlarged')}`}
            </p>
          </div>
          {axis && (
            <label className={getLabelClass(isDark)}>
              {t('shareDialog.position')}
              <input
                type="range" min={0} max={100} value={Math.round(focus[axis] * 100)}
                onChange={e => setFocus({ ...focus, [axis]: Number(e.target.value) / 100 })}
                className="mt-1.5 w-full accent-accent-500"
              />
            </label>
          )}
          {layout === 'clean' ? (
            <p className={`text-sm ${muted}`}>{t('shareDialog.cleanNote')}</p>
          ) : (
            <label className={getLabelClass(isDark)}>
              {t('shareDialog.titleField')}
              <input value={words.title} onChange={e => setEdits(v => ({ ...v, title: e.target.value }))} maxLength={80} className={`${input} mt-1.5`} />
            </label>
          )}
          <fieldset className="flex flex-col gap-1.5">
            <legend className={getLabelClass(isDark)}>{t('shareDialog.details')}</legend>
            {row(t('shareDialog.subtitleField'), options.showSubtitle, v => change({ showSubtitle: v }), words.subtitle, v => setEdits(e => ({ ...e, subtitle: v })))}
            {SHARE_FACTS.map(fact => row(
              t(`shareDialog.facts.${fact}`), options.shown.includes(fact), v => toggleFact(fact, v),
              fact === 'author' ? options.author : words.facts[fact] ?? '',
              v => (fact === 'author' ? change({ author: v }) : setFact(fact, v)),
            ))}
            {(layout === 'caption' || layout === 'details') && (
              <Checkbox checked={options.showBrand} onChange={v => change({ showBrand: v })}>{t('shareDialog.brand')}</Checkbox>
            )}
          </fieldset>
          <p className={`text-xs ${muted}`}>{t('shareDialog.checkNote')}</p>
        </div>
      </div>
      )}

      <div ref={footer} className={`flex flex-wrap items-center gap-2 border-t px-5 py-3 ${line}`}>
        {mode === 'publish' ? (
          <p role="status" className={`min-h-5 flex-1 text-xs ${notice?.ok === false ? 'text-danger-500' : muted}`}>{notice?.text}</p>
        ) : (<>
        <Button variant="secondary" onClick={copyDetails} disabled={pending} className="max-sm:mr-auto">{t('shareDialog.copyDetails')}</Button>
        <p role="status" className={`order-first basis-full text-xs empty:hidden sm:order-none sm:min-w-0 sm:flex-1 sm:basis-0 sm:empty:block ${notice?.ok === false ? 'text-danger-500' : muted}`}>{notice?.text}</p>
        {canCopyPicture && (
          <Button variant="secondary" onClick={() => void copyPicture()} disabled={!source || copying}><Copy className="h-4 w-4" />{t('shareDialog.copy')}</Button>
        )}
        <Button variant={canShare ? 'secondary' : 'primary'} onClick={() => void download()} disabled={!ready || saving}><Download className="h-4 w-4" />{t('imageViewer.download')}</Button>
        {canShare && (
          <Button onClick={() => void share()} disabled={!ready}><Share2 className="h-4 w-4" />{t('imageViewer.share')}</Button>
        )}
        </>)}
      </div>
    </Modal>
  );
}
