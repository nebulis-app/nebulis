import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCw } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { Button } from '../../ui/Button';
import { WHOLE_FRAME, isWholeFrame, type BookFrame, type BookTurn } from '../../../lib/bookDesign';
import { BookPicture } from '../../print/book/BookPicture';

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * Crops and turns a picture for its page: drag it, or use the sliders, inside a box of the page's own shape.
 * `aspect` is that box's width over its height.
 */
export function PictureFramer({ src, aspect, frame, onChange }: { src: string; aspect: number; frame: BookFrame; onChange: (frame: BookFrame | null) => void }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const id = useId();
  const drag = useRef<{ x: number; y: number; from: BookFrame } | null>(null);
  const set = (patch: Partial<BookFrame>) => {
    const next = { ...frame, ...patch };
    onChange(isWholeFrame(next) ? null : next);
  };
  const slider = (key: 'x' | 'y' | 'zoom', min: number, max: number, step: number) => (
    <label htmlFor={`${id}-${key}`} className={`grid grid-cols-[6.5rem_1fr] items-center gap-3 text-xs ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
      {t(`books.frame.${key}`)}
      <input id={`${id}-${key}`} type="range" min={min} max={max} step={step} value={frame[key]} className="w-full accent-accent-500" onChange={e => set({ [key]: Number(e.target.value) })} />
    </label>
  );

  return (
    <div className="space-y-3" data-picture-framer>
      <div
        aria-hidden="true"
        style={{ aspectRatio: aspect, width: `min(100%, ${(18 * aspect).toFixed(2)}rem)` }}
        className="relative mx-auto cursor-grab touch-none select-none overflow-hidden rounded-lg bg-slate-950 active:cursor-grabbing"
        onDragStart={e => e.preventDefault()}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, from: frame }; }}
        onPointerMove={e => {
          if (!drag.current) return;
          const box = e.currentTarget.getBoundingClientRect();
          const { from } = drag.current;
          set({
            x: Math.round(clamp(from.x - ((e.clientX - drag.current.x) / box.width) * (100 / from.zoom), 0, 100)),
            y: Math.round(clamp(from.y - ((e.clientY - drag.current.y) / box.height) * (100 / from.zoom), 0, 100)),
          });
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
      >
        <BookPicture src={src} alt="" frame={frame} />
      </div>
      {slider('zoom', 1, 4, 0.05)}
      {slider('x', 0, 100, 1)}
      {slider('y', 0, 100, 1)}
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={() => set({ turn: ((frame.turn + 90) % 360) as BookTurn })}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />{t('books.frame.turn')}
        </Button>
        <Button variant="ghost" size="sm" disabled={isWholeFrame(frame)} onClick={() => onChange(isWholeFrame(frame) ? WHOLE_FRAME : null)}>{t('books.frame.reset')}</Button>
      </div>
    </div>
  );
}
