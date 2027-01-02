import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Loader2, Printer } from 'lucide-react';
import { Button } from '../ui/Button';
import { Tip } from '../ui/Tip';
import { QueryFailure } from '../ui/QueryFailure';
import { failedQueries, type QueryLike } from '../../lib/failedQuery';
import { formatDateTime } from '../../lib/formatLocale';

/**
 * A page made to be printed or saved as PDF: an A4 sheet in ink on white whatever the app's theme, with a toolbar that
 * stays on screen only. The browser's own print dialog does the rest ("Save as PDF" is one of its printers), so nothing
 * here needs a PDF library. index.css's print rules leave only `[data-print-document]` on paper.
 */
export function PrintDocument({ title, subtitle, loading, waiting, needs = [], children }: {
  title: string;
  subtitle?: string;
  loading?: boolean;
  /** Figures are still on their way: the page shows, but it cannot be printed yet. */
  waiting?: boolean;
  /** The queries the page cannot be printed without. If one failed, the page says so instead of printing gaps as facts. */
  needs?: QueryLike[];
  children: ReactNode;
}) {
  const { t } = useTranslation('common');
  const navigate = useNavigate();
  const failed = failedQueries(needs).length > 0;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button variant="ghost" onClick={() => navigate(-1)}>
          <ArrowLeft className="h-4 w-4" />
          {t('print.back')}
        </Button>
        <div className="flex items-center gap-3">
          <Tip text={t('print.hint')} className="inline-flex">
            <Button onClick={() => window.print()} disabled={loading || waiting || failed}>
              <Printer className="h-4 w-4" />
              {t('print.print')}
            </Button>
          </Tip>
        </div>
      </div>
      {failed ? <QueryFailure queries={needs} /> : (
      <article
        data-print-document
        className="mx-auto max-w-[210mm] rounded-lg bg-white px-[14mm] py-[12mm] text-[10.5pt] leading-snug text-slate-900 shadow-xl print:max-w-none print:rounded-none print:p-0 print:shadow-none"
      >
        <header className="mb-5 border-b border-slate-300 pb-3">
          <h1 className="font-display text-[18pt] font-bold leading-tight">{title}</h1>
          {subtitle && <p className="mt-1 text-[10pt] text-slate-600">{subtitle}</p>}
        </header>
        {loading ? <Loader2 className="h-5 w-5 animate-spin text-slate-400" /> : children}
        <footer className="mt-6 border-t border-slate-200 pt-2 text-[8pt] text-slate-500">
          {t('print.footer', { date: formatDateTime(new Date()) })}
        </footer>
      </article>
      )}
    </div>
  );
}

export function PrintSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5 break-inside-avoid-page">
      <h2 className="mb-1.5 text-[12pt] font-semibold text-slate-800">{title}</h2>
      {children}
    </section>
  );
}

/** Label and value pairs, four to a row on paper. */
export function PrintFacts({ facts }: { facts: [string, ReactNode][] }) {
  const shown = facts.filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (shown.length === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-1.5 sm:grid-cols-4 print:grid-cols-4">
      {shown.map(([label, value]) => (
        <div key={label}>
          <dt className="text-[8pt] uppercase tracking-wide text-slate-500">{label}</dt>
          <dd className="font-medium tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PrintTable({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <table className="w-full border-collapse text-[9.5pt]">
      <thead>
        <tr className="border-b border-slate-300 text-left text-[8pt] uppercase tracking-wide text-slate-500">
          {head.map(h => <th key={h} className="py-1 pr-3 font-medium">{h}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="break-inside-avoid border-b border-slate-100 align-top">
            {r.map((c, j) => <td key={j} className="py-1 pr-3">{c}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A calibration or logbook state in ink that reads in black and white too: a word, not only a color. */
export function PrintMark({ tone, children }: { tone: 'ok' | 'warn' | 'missing' | 'none' | 'problem' | 'observation' | 'note'; children: ReactNode }) {
  const cls = {
    ok: 'border-emerald-600 text-emerald-700',
    warn: 'border-amber-600 text-amber-700',
    missing: 'border-red-600 text-red-700',
    problem: 'border-red-600 text-red-700',
    none: 'border-slate-300 text-slate-500',
    observation: 'border-sky-600 text-sky-700',
    note: 'border-slate-400 text-slate-600',
  }[tone];
  return <span className={`inline-block whitespace-nowrap rounded-lg border px-1 text-[8pt] font-medium ${cls}`}>{children}</span>;
}
