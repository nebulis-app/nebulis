import { useTranslation } from 'react-i18next';
import type { BookFacts } from '../../lib/book';
import { nightLabel } from '../../lib/objectStory';
import { formatDate, formatNumber } from '../../lib/formatLocale';

/** The span of nights, as the chapters write it. */
function span(facts: BookFacts): string | null {
  if (!facts.first || !facts.last) return null;
  return facts.first === facts.last ? nightLabel(facts.first) : `${nightLabel(facts.first)} – ${nightLabel(facts.last)}`;
}

/**
 * The title page, after the cover: the title set large a third of the way down, the subtitle, and a line on what is
 * inside. Drawn in the print view (pages/print/BookPrint.tsx) and in the editor's preview; it carries no page number.
 */
export function BookTitlePage({ title, subtitle, author, facts, photo = false }: {
  title: string; subtitle: string | null; author?: string | null; facts: BookFacts; /** Set large and to the left, as a photo book's title page. */ photo?: boolean;
}) {
  const { t } = useTranslation('catalogs');
  const line = [t('books.ends.objects', { count: facts.objects }), span(facts)].filter(Boolean).join(photo ? ', ' : ' · ');
  if (photo) {
    return (
      <div className="flex min-h-[calc(var(--paper-h)_-_42mm)] flex-col pt-[48mm]">
        <h1 className="break-words text-balance font-display text-[calc(52pt*var(--book-scale))] leading-[0.98]">{title}</h1>
        {subtitle && <p className="mt-6 max-w-[120mm] text-[16pt] font-light leading-snug">{subtitle}</p>}
        <div className="mt-auto text-[11pt]">
          {author && <p>{author}</p>}
          <p className="text-[var(--paper-quiet)]">{line}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="pt-[62mm] text-center">
      <h1 className="font-display text-[30pt] font-bold leading-tight">{title}</h1>
      {subtitle && <p className="mt-3 text-[14pt] text-[var(--paper-quiet)]">{subtitle}</p>}
      {author && <p className="mt-3 text-[12pt]">{author}</p>}
      <div className="mx-auto my-8 h-px w-16 bg-[var(--paper-rule)]" aria-hidden="true" />
      <p className="text-[10pt] text-[var(--paper-quiet)]">{line}</p>
    </div>
  );
}

/**
 * The closing page: what the book holds, when it was imaged and with what, the day it was printed, and the app's
 * mark, which stays off the cover. `telescopes` are the names of `facts.telescopeIds`.
 */
export function BookColophon({ facts, telescopes, printedOn }: { facts: BookFacts; telescopes: string[]; printedOn: Date }) {
  const { t } = useTranslation('catalogs');
  const rows: [string, string | null][] = [
    [t('books.ends.objectsLabel'), formatNumber(facts.objects)],
    [t('books.ends.nightsLabel'), facts.nights ? formatNumber(facts.nights) : null],
    [t('books.ends.imaged'), span(facts)],
    [t('books.ends.telescopes'), telescopes.length ? telescopes.join(', ') : null],
  ];
  return (
    // Tall enough to put the last lines at the foot of the page, and short of the full page area (less its 30 mm of
    // margins) by more than the room text is counted with (lib/book.ts BOOK_TEXT_GROWTH), so it stays one page.
    <div className="flex min-h-[calc(var(--paper-h)_-_42mm)] flex-col">
      <h2 className="mb-4 font-display text-[18pt] font-bold">{t('books.ends.about')}</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[10pt]">
        {rows.filter(([, v]) => v).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-[var(--paper-quiet)]">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-auto text-[9pt] text-[var(--paper-quiet)]">
        <p>{t('books.ends.printed', { date: formatDate(printedOn, { day: 'numeric', month: 'long', year: 'numeric' }) })}</p>
        <p className="mt-1">
          {t('books.ends.madeWith')}{' '}
          <span className="font-display font-bold tracking-tight text-[var(--paper-ink)]">Neb<span className="text-[var(--paper-brand)]">ulis</span></span>
        </p>
      </div>
    </div>
  );
}
