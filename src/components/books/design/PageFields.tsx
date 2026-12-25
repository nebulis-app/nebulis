import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import type { BookDraft } from '../../../hooks/useBookContent';
import { BOOK_INDEXES } from '../../../lib/api/books';
import type { BookBackPage, BookDesign, BookFrontPage } from '../../../lib/bookDesign';
import { getInputClass } from '../../ui/formClasses';
import { Select } from '../../ui/Select';
import { Field } from './Field';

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
  const words = (id: string, label: string, value: string | null | undefined, max: number, rows: number, onChange: (v: string | null) => void) => (
    <Field label={label} htmlFor={id} hint={value?.trim() ? null : t('books.design.emptyPage')}>
      <textarea id={id} rows={rows} className={getInputClass(isDark)} maxLength={max} value={value ?? ''} onChange={e => onChange(e.target.value || null)} />
    </Field>
  );
  switch (page) {
    case 'dedication': return words('book-dedication', t('books.design.dedicationText'), design.dedication, 2000, 2, v => onDesign({ dedication: v }));
    case 'introduction': return words('book-intro', t('books.design.introductionText'), draft.introduction, 20000, 4, v => onDraft({ introduction: v }));
    case 'author': return words('book-about-author', t('books.design.authorText'), design.authorText, 5000, 3, v => onDesign({ authorText: v }));
    case 'closing': return words('book-closing', t('books.design.closingText'), design.closingText, 1000, 2, v => onDesign({ closingText: v }));
    case 'contents':
      return (
        <Field label={t('books.design.contentsAs')} htmlFor="book-contents">
          <Select id="book-contents" value={design.contents} onChange={e => onDesign({ contents: e.target.value as BookDesign['contents'] })}>
            <option value="list">{t('books.contentsAs.list')}</option>
            <option value="pictures">{t('books.contentsAs.pictures')}</option>
          </Select>
        </Field>
      );
    case 'index':
      return (
        <Field label={t('books.design.indexBy')} htmlFor="book-index">
          <Select id="book-index" value={draft.index} onChange={e => onDraft({ index: e.target.value as BookDraft['index'] })}>
            {BOOK_INDEXES.filter(i => i !== 'none').map(i => <option key={i} value={i}>{t(`books.indexBy.${i}`)}</option>)}
          </Select>
        </Field>
      );
    default: return null;
  }
}
