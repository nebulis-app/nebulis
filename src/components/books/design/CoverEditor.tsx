import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { smallPicture, type BookContent } from '../../../hooks/useBookContent';
import { BOOK_COVER_TITLES, WHOLE_FRAME, type BookDesign } from '../../../lib/bookDesign';
import { choiceSelected } from '../../filters/selection';
import { Field } from './Field';
import { PictureFramer } from './PictureFramer';

/** Where the title stands on the cover, and which part of the picture shows. */
export function CoverEditor({ design, content, onDesign }: { design: BookDesign; content: BookContent; onDesign: (patch: Partial<BookDesign>) => void }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const { paper, coverPicture } = content;
  if (!coverPicture) return <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('books.preview.noCover')}</p>;
  return (
    <div className="space-y-5">
      <Field label={t('books.design.coverTitle')}>
        <div className="flex flex-wrap gap-2">
          {BOOK_COVER_TITLES.map(at => (
            <button key={at} type="button" aria-pressed={design.coverTitle === at} onClick={() => onDesign({ coverTitle: at })}
              className={`min-h-9 rounded-full px-3 text-xs font-medium ${design.coverTitle === at ? choiceSelected(isDark) : isDark ? 'text-slate-300 ring-1 ring-inset ring-slate-700 hover:bg-slate-800' : 'text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-100'}`}>
              {t(`books.coverTitles.${at}`)}
            </button>
          ))}
        </div>
      </Field>
      <Field label={t('books.design.crop')}>
        <PictureFramer
          src={smallPicture(coverPicture, 1200)}
          aspect={paper.widthMm / (paper.heightMm * (design.coverTitle === 'below' ? 0.72 : 1))}
          frame={design.coverFrame ?? WHOLE_FRAME}
          onChange={f => onDesign({ coverFrame: f })}
        />
      </Field>
    </div>
  );
}
