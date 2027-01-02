import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import type { BookDraft } from '../../../hooks/useBookContent';
import { BOOK_INDEXES } from '../../../lib/api/books';
import type { BookBackPage, BookDesign, BookFrontPage } from '../../../lib/bookDesign';
import { Button } from '../../ui/Button';
import { Select } from '../../ui/Select';
import { Field } from './Field';
import { TextEditModal } from './TextEditModal';

interface WordEdit {
  label: string;
  value: string;
  maxLength: number;
  rows: number;
  save: (value: string | null) => void;
}

/** What one of the pages before or after the objects needs: its words, or how it is laid out. */
export function PageFields({ page, draft, design, onDraft, onDesign }: {
  page: BookFrontPage | BookBackPage;
  draft: BookDraft;
  design: BookDesign;
  onDraft: (patch: Partial<BookDraft>) => void;
  onDesign: (patch: Partial<BookDesign>) => void;
}) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const [editing, setEditing] = useState<WordEdit | null>(null);
  const words = (label: string, value: string | null | undefined, maxLength: number, rows: number, save: (value: string | null) => void) => (
    <Field label={label}>
      <div className="flex items-start gap-3">
        <p className={`line-clamp-3 min-w-0 flex-1 whitespace-pre-line text-sm leading-relaxed ${value?.trim() ? (isDark ? 'text-slate-200' : 'text-slate-700') : (isDark ? 'text-slate-500' : 'text-slate-400')}`}>
          {value?.trim() ? value : t('books.design.emptyPage')}
        </p>
        <Button
          aria-label={`${t('books.edit')} ${label}`}
          variant="secondary"
          size="sm"
          onClick={() => setEditing({ label, value: value ?? '', maxLength, rows, save })}
        >
          {t('books.edit')}
        </Button>
      </div>
    </Field>
  );

  let content = null;
  switch (page) {
    case 'dedication': content = words(t('books.design.dedicationText'), design.dedication, 2000, 3, value => onDesign({ dedication: value })); break;
    case 'introduction': content = words(t('books.design.introductionText'), draft.introduction, 20000, 8, value => onDraft({ introduction: value })); break;
    case 'author': content = words(t('books.design.authorText'), design.authorText, 5000, 4, value => onDesign({ authorText: value })); break;
    case 'closing': content = words(t('books.design.closingText'), design.closingText, 1000, 3, value => onDesign({ closingText: value })); break;
    case 'contents':
      content = (
        <Field label={t('books.design.contentsAs')} htmlFor="book-contents">
          <Select id="book-contents" value={design.contents} onChange={e => onDesign({ contents: e.target.value as BookDesign['contents'] })}>
            <option value="list">{t('books.contentsAs.list')}</option>
            <option value="pictures">{t('books.contentsAs.pictures')}</option>
            <option value="picturesPlain">{t('books.contentsAs.picturesPlain')}</option>
          </Select>
        </Field>
      );
      break;
    case 'index':
      content = (
        <Field label={t('books.design.indexBy')} htmlFor="book-index">
          <Select id="book-index" value={draft.index} onChange={e => onDraft({ index: e.target.value as BookDraft['index'] })}>
            {BOOK_INDEXES.filter(i => i !== 'none').map(i => <option key={i} value={i}>{t(`books.indexBy.${i}`)}</option>)}
          </Select>
        </Field>
      );
      break;
  }
  return (
    <>
      {content}
      {editing && (
        <TextEditModal
          title={editing.label}
          initial={editing.value}
          hint={t('books.design.emptyPage')}
          maxLength={editing.maxLength}
          rows={editing.rows}
          saveLabel={t('books.save')}
          onCancel={() => setEditing(null)}
          onSave={text => {
            const value = text.trim() ? text : null;
            if (value !== (editing.value || null)) editing.save(value);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}