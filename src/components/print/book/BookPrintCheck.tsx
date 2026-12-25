import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, Info } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { BOOK_FEWEST_PAGES, type BookIssue } from '../../../lib/bookPlan';
import { BOOK_SOFT_DPI } from '../../../lib/book';

export interface LowRes { name: string; dpi: number; onCover: boolean }

/** What to look at before printing: what would show on paper first, then what only matters to a print shop. */
export function BookPrintCheck({ issues, lowRes }: { issues: BookIssue[]; lowRes: LowRes[] }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const text = (i: BookIssue): string => {
    switch (i.kind) {
      case 'title': return t('books.check.title');
      case 'noPicture': return t('books.check.noPicture', { list: i.names.join(', ') });
      case 'longText': return t('books.check.longText', { list: i.names.join(', ') });
      case 'fewPages': return t('books.check.fewPages', { count: i.pages, least: BOOK_FEWEST_PAGES });
      case 'oddPages': return t('books.check.oddPages', { count: i.pages });
      case 'bleed': return t('books.check.bleed');
    }
  };
  const shopOnly = (i: BookIssue) => i.kind === 'fewPages' || i.kind === 'oddPages' || i.kind === 'bleed';
  const lines = [
    ...(lowRes.length ? [{ key: 'soft', shop: false, text: t('books.shop.lowRes', {
      soft: BOOK_SOFT_DPI, list: lowRes.map(r => t(r.onCover ? 'books.shop.lowResCover' : 'books.shop.lowResPage', { name: r.name, dpi: r.dpi })).join(', '),
    }) }] : []),
    ...issues.map(i => ({ key: i.kind, shop: shopOnly(i), text: text(i) })),
  ].sort((a, b) => Number(a.shop) - Number(b.shop));

  return (
    <section aria-label={t('books.check.heading')} className="space-y-1 text-xs print:hidden" role="status">
      {lines.length === 0 ? (
        <p className="flex items-center gap-1.5 text-slate-500"><Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{t('books.check.ok')}</p>
      ) : lines.map(l => (
        <p key={l.key} data-check={l.key} className={`flex items-start gap-1.5 ${l.shop ? 'text-slate-500' : isDark ? 'text-amber-300' : 'text-amber-700'}`}>
          {l.shop ? <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          {l.text}
        </p>
      ))}
    </section>
  );
}
