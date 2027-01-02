import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Crop } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { smallPicture, type BookContent } from '../../../hooks/useBookContent';
import { BOOK_COVER_TITLES, WHOLE_FRAME, type BookDesign } from '../../../lib/bookDesign';
import { choiceSelected } from '../../filters/selection';
import { Button } from '../../ui/Button';
import { Field } from './Field';
import { PictureFramer } from './PictureFramer';
import { TextEditModal } from './TextEditModal';

/** Where the title stands on the cover, and which part of the picture shows. */
export function CoverEditor({ design, content, onDesign }: { design: BookDesign; content: BookContent; onDesign: (patch: Partial<BookDesign>) => void }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const [cropping, setCropping] = useState(false);
  const [editing, setEditing] = useState<'back' | 'spine' | null>(null);
  const { paper, coverPicture } = content;
  if (!coverPicture) return <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('books.preview.noCover')}</p>;
  const aspect = paper.widthMm / (paper.heightMm * (design.coverTitle === 'below' ? 0.72 : 1));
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
        <Button variant="secondary" size="sm" onClick={() => setCropping(true)}>
          <Crop className="h-4 w-4" aria-hidden="true" />{t('books.design.crop')}
        </Button>
      </Field>
      {(['back', 'spine'] as const).map(part => {
        const value = part === 'back' ? design.backText ?? '' : design.spineText ?? '';
        const label = t(part === 'back' ? 'books.design.backText' : 'books.design.spineText');
        return (
          <Field key={part} label={label}>
            <div className="flex items-start gap-3">
              <p className={`line-clamp-3 min-w-0 flex-1 whitespace-pre-line text-sm leading-relaxed ${value.trim() ? (isDark ? 'text-slate-200' : 'text-slate-700') : (isDark ? 'text-slate-500' : 'text-slate-400')}`}>
                {value.trim() ? value : (part === 'spine' ? t('books.design.spineHint') : t('books.design.emptyPage'))}
              </p>
              <Button aria-label={`${t('books.edit')} ${label}`} variant="secondary" size="sm" onClick={() => setEditing(part)}>{t('books.edit')}</Button>
            </div>
          </Field>
        );
      })}
      {cropping && (
        <PictureFramer
          src={smallPicture(coverPicture, 1200)}
          aspect={aspect}
          frame={design.coverFrame ?? WHOLE_FRAME}
          onChange={f => onDesign({ coverFrame: f })}
          onClose={() => setCropping(false)}
        />
      )}
      {editing && (
        <TextEditModal
          title={t(editing === 'back' ? 'books.design.backText' : 'books.design.spineText')}
          initial={editing === 'back' ? design.backText ?? '' : design.spineText ?? ''}
          hint={editing === 'spine' ? t('books.design.spineHint') : t('books.design.emptyPage')}
          maxLength={editing === 'back' ? 2000 : 200}
          rows={editing === 'back' ? 5 : 2}
          saveLabel={t('books.save')}
          onCancel={() => setEditing(null)}
          onSave={text => {
            const value = text.trim() ? text : null;
            onDesign(editing === 'back' ? { backText: value } : { spineText: value });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}
