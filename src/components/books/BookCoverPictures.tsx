import { useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { smallPicture } from '../../hooks/useBookContent';
import { pictureChoices, type StoryPicture } from '../../lib/objectStory';

/** When the cover object has more than one picture, a row of them to choose from. */
export function BookCoverPictures({ pictures, picture, onPickPicture }: { pictures: StoryPicture[]; picture: StoryPicture | null; onPickPicture: (id: string) => void }) {
  const { t } = useTranslation('catalogs');
  const { t: to } = useTranslation('observations');
  const { isDark } = useTheme();
  // The chosen picture may be far along the row: scroll the row (never the page) to show it.
  const row = useRef<HTMLDivElement>(null);
  const pickedId = picture?.id;
  useLayoutEffect(() => {
    const el = row.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row.current || !el) return;
    const { offsetLeft: left, offsetWidth: width } = el;
    const { scrollLeft, clientWidth } = row.current;
    if (left < scrollLeft || left + width > scrollLeft + clientWidth) row.current.scrollLeft = left - (clientWidth - width) / 2;
  }, [pickedId, pictures.length]);
  if (pictures.length < 2) return null;
  const choices = pictureChoices(pictures, when => to('objectStory.stackPicture', { when }));

  return (
    <fieldset className="min-w-0">
      <legend className={`mb-2 text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('books.fields.coverPicture')}</legend>
      <div ref={row} className="no-scrollbar relative -mx-1 flex gap-2 overflow-x-auto px-1 py-1">
        {pictures.map((p, i) => {
          const on = p.id === picture?.id;
          return (
            <button
              key={p.id}
              type="button"
              aria-pressed={on}
              aria-label={choices[i].label}
              onClick={() => onPickPicture(p.id)}
              className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg ${on ? `ring-2 ${isDark ? 'ring-slate-100' : 'ring-slate-800'}` : `ring-1 ${isDark ? 'ring-slate-700' : 'ring-slate-300'} opacity-70 hover:opacity-100`}`}
            >
              <img src={smallPicture(p, 160)} alt="" loading="lazy" className="h-full w-full object-cover" />
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
