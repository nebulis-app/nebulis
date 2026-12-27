import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, Crop, Plus, X } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { smallPicture } from '../../../hooks/useBookContent';
import { useImageAspects } from '../../../hooks/useImageAspects';
import { frameOf, lookOf, moved, type BookDesign, type BookFrame } from '../../../lib/bookDesign';
import { pictureChoices, type Paper, type StoryPicture } from '../../../lib/objectStory';
import { getInputClass } from '../../ui/formClasses';
import { Tip } from '../../ui/Tip';
import { BookPicture } from '../../print/book/BookPicture';
import { pictureCaption } from '../../../lib/pictureCaption';
import { Field } from './Field';
import { PictureFramer } from './PictureFramer';

/**
 * The pictures of one object in the book: those that print, in order (the first is the main one), each with its caption
 * and its crop, and under them the others the object has. Choosing by hand replaces the book's number of pictures.
 */
export function ObjectPictures({ objectId, design, paper, printed, all, chosen, onChoose, onFrame, onCaption }: {
  objectId: string;
  design: BookDesign;
  paper: Paper;
  printed: StoryPicture[];
  all: StoryPicture[];
  /** The pictures were picked by hand. */
  chosen: boolean;
  /** The pictures to print, in order; null for the book's own choice. */
  onChoose: (ids: string[] | null) => void;
  onFrame: (pictureId: string, frame: BookFrame | null) => void;
  onCaption: (pictureId: string, text: string | null) => void;
}) {
  const { t } = useTranslation('catalogs');
  const { t: to } = useTranslation('observations');
  const { isDark } = useTheme();
  const [framing, setFraming] = useState<string | null>(null);
  const caption = pictureCaption(design, objectId);
  const names = new Map(pictureChoices(all, when => to('objectStory.stackPicture', { when })).map(c => [c.id, c.label]));
  const ids = printed.map(p => p.id);
  const others = all.filter(p => !ids.includes(p.id));
  const aspects = useImageAspects(printed.map(p => smallPicture(p)));
  const look = lookOf(design, objectId);
  const icon = `flex h-9 w-9 shrink-0 items-center justify-center rounded-lg disabled:opacity-30 ${isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}`;
  const button = (label: string, Icon: typeof Crop, onClick: () => void, disabled = false, pressed?: boolean) => (
    <Tip text={label} describe={false} className="inline-flex">
      <button type="button" className={icon} aria-label={label} aria-expanded={pressed} disabled={disabled} onClick={onClick}><Icon className="h-4 w-4" aria-hidden="true" /></button>
    </Tip>
  );
  /** The shape the picture has on its page: the page's for one that fills it, otherwise its own. */
  const shapeOf = (i: number) => {
    if (i === 0 && look.layout === 'page') return paper.widthMm / paper.heightMm;
    if (i === 0 && look.layout === 'spread') return (2 * paper.widthMm) / paper.heightMm;
    return frameOf(design, objectId, ids[i]).turn % 180 === 0 ? aspects[i] : 1 / aspects[i];
  };

  if (all.length === 0) return <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{to('objectStory.noPicture')}</p>;
  return (
    <Field label={t('books.pictures.heading')} onReset={chosen ? () => onChoose(null) : null}>
      <ol className="space-y-2">
        {printed.map((p, i) => {
          const name = names.get(p.id) ?? '';
          return (
            <li key={p.id} data-printed-picture className={`rounded-xl border p-2 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="relative block h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-slate-950"><BookPicture src={smallPicture(p)} alt="" frame={frameOf(design, objectId, p.id)} /></span>
                {look.captions ? (
                  <input
                    aria-label={t('books.pictures.caption', { name })}
                    className={`${getInputClass(isDark)} !w-auto min-w-0 flex-1 !px-3 !py-2 !text-xs`}
                    maxLength={600}
                    placeholder={caption(p)}
                    value={design.objects[objectId]?.captionTexts?.[p.id] ?? ''}
                    onChange={e => onCaption(p.id, e.target.value || null)}
                  />
                ) : <span className={`min-w-0 flex-1 truncate text-xs ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{name}</span>}
                <span className="flex">
                  {button(t('books.pictures.crop', { name }), Crop, () => setFraming(framing === p.id ? null : p.id), false, framing === p.id)}
                  {button(t('books.moveEarlier', { name }), ArrowUp, () => onChoose(moved(ids, i, -1)), i === 0)}
                  {button(t('books.moveLater', { name }), ArrowDown, () => onChoose(moved(ids, i, 1)), i === ids.length - 1)}
                  {button(t('books.remove', { name }), X, () => onChoose(ids.filter(x => x !== p.id)), ids.length === 1)}
                </span>
              </div>
              {framing === p.id && (
                <div className="mt-3">
                  <PictureFramer src={smallPicture(p, 1200)} aspect={shapeOf(i)} frame={frameOf(design, objectId, p.id)} onChange={f => onFrame(p.id, f)} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {others.length > 0 && (
        <>
          <p className={`mb-2 mt-3 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('books.pictures.add')}</p>
          <ul className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
            {others.map(p => (
              <li key={p.id}>
                <Tip text={names.get(p.id) ?? ''} describe={false} className="inline-flex">
                  <button type="button" aria-label={t('books.pictures.addOne', { name: names.get(p.id) ?? '' })} onClick={() => onChoose([...ids, p.id])}
                    className="group relative block h-14 w-14 overflow-hidden rounded-lg bg-slate-950">
                    <img src={smallPicture(p)} alt="" loading="lazy" className="h-full w-full object-cover opacity-70 group-hover:opacity-100" />
                    <span className="absolute bottom-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white"><Plus className="h-3.5 w-3.5" aria-hidden="true" /></span>
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </>
      )}
    </Field>
  );
}
