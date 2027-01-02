import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCw } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { useImageAspects } from '../../../hooks/useImageAspects';
import { Button } from '../../ui/Button';
import { Modal } from '../../ui/Modal';
import { CropOverlay } from '../../processing/CropOverlay';
import { isWholeFrame, type BookFrame, type BookTurn } from '../../../lib/bookDesign';
import type { CropBox } from '../../../lib/cropBox';
import { boxOfFrame, frameFromBox, shownAspect, turnedBox } from '../../../lib/bookFrame';
import { BookPicture } from '../../print/book/BookPicture';

/**
 * Crops and turns a picture for a page in a dialog: drag a box over the whole picture and press Crop. The box keeps
 * the page's own shape (`aspect`, its width over its height), so what is drawn is what prints.
 */
export function PictureFramer({ src, aspect, frame, onChange, onClose }: {
  src: string;
  aspect: number;
  frame: BookFrame;
  onChange: (frame: BookFrame | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation('catalogs');
  const { t: tc } = useTranslation('common');
  const { isDark } = useTheme();
  const [naturalAspect] = useImageAspects([src]);
  const [turn, setTurn] = useState<BookTurn>(frame.turn);
  // Null until the user crops: the box follows the picture's real shape once it is known.
  const [draft, setDraft] = useState<CropBox | null>(null);
  const imageAspect = shownAspect(naturalAspect, turn);
  const box = draft ?? boxOfFrame(frame, aspect, imageAspect);
  const ratio = aspect / imageAspect;

  const rotate = () => {
    setDraft(turnedBox(box, turn, aspect, naturalAspect));
    setTurn(previous => ((previous + 90) % 360) as BookTurn);
  };
  const draftFrame = frameFromBox(box, turn, aspect, imageAspect);
  const setFrame = (patch: Partial<BookFrame>) => setDraft(boxOfFrame({ ...draftFrame, ...patch }, aspect, imageAspect));
  const slider = (key: 'zoom' | 'x' | 'y', min: number, max: number, step: number) => (
    <label key={key} className={`grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
      {t(`books.frame.${key}`)}
      <input type="range" min={min} max={max} step={step} value={draftFrame[key]} className="w-full accent-accent-500"
        onChange={e => setFrame({ [key]: Number(e.target.value) })} />
    </label>
  );
  const canReset = !isWholeFrame(frame) || !isWholeFrame(draftFrame);
  const reset = () => {
    if (!isWholeFrame(frame)) {
      onChange(null);
      onClose();
      return;
    }
    setDraft(null);
    setTurn(0);
  };
  const apply = () => {
    const next = frameFromBox(box, turn, aspect, imageAspect);
    onChange(isWholeFrame(next) ? null : next);
    onClose();
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('books.design.crop')}
      hideTitle
      className={`w-full max-w-3xl max-h-[90dvh] overflow-y-auto rounded-3xl border p-6 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('books.design.crop')}</h2>
      <div data-picture-framer className="mt-4 flex justify-center">
        <div
          className="relative overflow-hidden rounded-lg bg-slate-950"
          style={{ aspectRatio: imageAspect, width: `min(100%, ${(62 * imageAspect).toFixed(2)}vh)` }}
        >
          <BookPicture src={src} alt="" frame={{ x: 50, y: 50, zoom: 1, turn }} />
          <CropOverlay box={box} onChange={setDraft} label={t('books.design.crop')} ratio={ratio} />
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {slider('zoom', 1, 4, 0.05)}
        {slider('x', 0, 100, 1)}
        {slider('y', 0, 100, 1)}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={rotate}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />{t('books.frame.turn')}
        </Button>
        <Button variant="ghost" disabled={!canReset} onClick={reset}>
          {t('books.frame.reset')}
        </Button>
        <div className="ml-auto flex gap-3">
          <Button variant="secondary" onClick={onClose}>{tc('confirmModal.cancel')}</Button>
          <Button onClick={apply}>{t('books.design.crop')}</Button>
        </div>
      </div>
    </Modal>
  );
}
