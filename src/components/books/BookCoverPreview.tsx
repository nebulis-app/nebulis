import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { getLibraryFileThumbnailUrl } from '../../lib/api/library';
import { pictureChoices, type Paper, type StoryPicture, type StoryTone } from '../../lib/objectStory';
import { PREVIEW_LOOK } from './previewFrame';

interface Props {
  title: string;
  subtitle: string | null;
  tone: StoryTone;
  paper: Paper;
  /** The cover object's name, for the picture's alt text; null when the book has no cover. */
  objectName: string | null;
  /** The picture on the cover now. */
  picture: StoryPicture | null;
  loading: boolean;
}

/** What a picture looks like at preview size: a telescope stack is a FITS or a large file, so its thumbnail. */
const previewSrc = (p: StoryPicture, size: number) => (p.kind === 'stack' ? getLibraryFileThumbnailUrl(p.path, size, size) : p.url);

/**
 * The book's cover as it will print (pages/print/BookPrint.tsx): the paper's shape and colors, the picture on the top
 * 72%, the title and subtitle under it. It follows the form as it is typed, so the person sees the book they are making.
 */
export function BookCoverPreview({ title, subtitle, tone, paper, objectName, picture, loading }: Props) {
  const { t } = useTranslation('catalogs');
  return (
    <figure
      data-tone={tone}
      aria-label={t('books.preview.label')}
      style={{ aspectRatio: `${paper.widthMm} / ${paper.heightMm}` } as CSSProperties}
      className={`@container ${PREVIEW_LOOK}`}
    >
      <div className="absolute inset-0 flex flex-col">
        {picture ? (
          <img src={previewSrc(picture, 800)} alt={objectName ?? ''} className="h-[72%] w-full object-cover" />
        ) : (
          <div className={`h-[45%] w-full bg-[var(--paper-block)] ${loading ? 'animate-pulse' : ''}`} />
        )}
        <div className="flex min-h-0 flex-1 flex-col justify-between px-[6.7cqw] pb-[5.7cqw] pt-[5.7cqw]">
          <div className="min-w-0">
            <p className="break-words font-display text-[max(4.7cqw,0.875rem)] font-bold leading-tight">{title}</p>
            {subtitle && <p className="mt-[1cqw] break-words text-[max(2.2cqw,0.6875rem)] text-[var(--paper-quiet)]">{subtitle}</p>}
          </div>
        </div>
      </div>
    </figure>
  );
}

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
      <div ref={row} className="relative flex gap-2 overflow-x-auto pb-1">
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
              <img src={previewSrc(p, 160)} alt="" loading="lazy" className="h-full w-full object-cover" />
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
