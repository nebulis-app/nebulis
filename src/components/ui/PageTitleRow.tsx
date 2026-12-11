/**
 * The plain page header that replaces a banner: the title, a muted line of
 * totals for the whole collection, and the page's own actions, on one row with
 * no card or artwork behind it. The grid or calendar is the page, so this stays
 * small. How many items the current filters show is a results line under the
 * toolbar, not here.
 *
 * Takes theme tokens, not the banner's white-on-dark styling, so it follows
 * Dark, Light, Space and Night.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, Info } from 'lucide-react';
import { Tip } from './Tip';

export interface HeaderStat {
  /** The figure, already formatted. Set in the display font. */
  value: string;
  label: string;
  /** Puts the words before the figure, for a figure that reads as a sentence ("Last observed 5 days ago"). */
  labelFirst?: boolean;
  /** A footnote on this figure, behind an info mark, so it does not take a place on the line. */
  tip?: string;
  /** Sets the figure in the danger color: a count of things that went wrong (failed syncs). */
  tone?: 'danger';
}

interface Props {
  title: string;
  isDark: boolean;
  /** A detail page's way back to the list it was opened from, on its own quiet line above the title. */
  back?: { to: string; label: string };
  /** Not drawn while false: the totals are zero until the data arrives, and zero must not read as "empty". */
  showStats: boolean;
  stats: HeaderStat[];
  /** Words after the figures (a date span, the telescope the counts are narrowed to). Hidden on a phone. */
  note?: ReactNode;
  /** One line shown in place of the figures once the data has arrived and there is nothing to count. */
  emptyHint?: string;
  /** Buttons on the right. */
  actions?: ReactNode;
  /** Extra classes on the figures line — e.g. a page with many figures hides them on a phone, where
   *  they cost more scroll than they are worth. */
  statsClassName?: string;
  /** Always puts the figures under the title. For a header whose line changes length in place (Settings'
   *  tabs), which would otherwise jump up beside the title whenever it happened to fit. */
  statsBelow?: boolean;
  /** A full-width block under the row (Observations' year chart). */
  children?: ReactNode;
}

export function PageTitleRow({ title, isDark, back, showStats, stats, note, emptyHint, actions, statsClassName, statsBelow, children }: Props) {
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  // The layout already pads the page by 2rem. The header is pulled up, and its own bottom margin (4 = 1rem, which wins over the parent's space-y) keeps it close to what it heads, so it reads as part of the page, not as a gap under the nav.
  return (
    <header className="-mt-3 mb-4 space-y-4">
      {back && (
        <Link
          to={back.to}
          className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
            isDark ? 'text-slate-400 hover:text-accent-400' : 'text-slate-500 hover:text-accent-600'
          }`}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {back.label}
        </Link>
      )}
      <div className="flex min-h-10 items-center justify-between gap-4">
        <div className={`flex min-w-0 gap-x-4 gap-y-1 ${statsBelow ? 'flex-col items-start' : 'flex-wrap items-baseline'}`}>
          <h1 className={`font-display text-2xl font-bold tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
            {title}
          </h1>
          {!showStats && emptyHint && <p className={`hidden text-sm sm:block ${quiet}`}>{emptyHint}</p>}
          {showStats && (
            <p className={`flex flex-wrap items-baseline gap-x-2 text-sm ${quiet} ${statsClassName ?? ''}`}>
              {stats.map(({ value, label, labelFirst, tip, tone }, i) => {
                const last = i === stats.length - 1;
                const figure = (
                  <>
                    {labelFirst && `${label} `}
                    <span className={`font-display font-semibold tabular-nums ${
                      tone === 'danger' ? (isDark ? 'text-red-400' : 'text-red-700') : isDark ? 'text-slate-200' : 'text-slate-800'
                    }`}>
                      {value}
                    </span>
                    {!labelFirst && ` ${label}`}
                  </>
                );
                return (
                  <span key={label} className="whitespace-nowrap">
                    {tip ? (
                      // The whole figure is the target, not just the 14px mark; the padding brings it to 24px tall without moving the line.
                      <Tip text={tip} focusable below className="-my-0.5 inline-block cursor-help rounded-lg py-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60">
                        {figure}
                        <Info className="ml-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
                      </Tip>
                    ) : figure}
                    {/* The dot trails its item, so a wrapped line never starts with one. The last one only
                        belongs to the note, which is hidden on a phone. */}
                    {(!last || note) && <span aria-hidden="true" className={`ml-2 ${last ? 'hidden md:inline' : ''}`}>·</span>}
                  </span>
                );
              })}
              {note && <span className="hidden whitespace-nowrap md:inline">{note}</span>}
            </p>
          )}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      {children}
    </header>
  );
}
