import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { BOOK_OBJECT_LAYOUTS, type BookObjectLayout } from '../../../lib/bookDesign';

const PICTURE = 'bg-linear-to-br from-slate-400 via-slate-500 to-slate-800';
const PAPER = 'relative block h-14 aspect-[3/4] overflow-hidden rounded-lg bg-slate-200 shadow-sm ring-1 ring-black/10';
const LINE = 'block h-[2px] rounded-full bg-slate-500/60';

const line = (width: string) => <span className={LINE} style={{ width }} />;

/** Small page diagrams, one for each layout choice. */
const SKETCH: Record<BookObjectLayout, ReactNode> = {
  page: (
    <span className={PAPER}>
      <span className={`absolute inset-0 ${PICTURE}`} />
    </span>
  ),
  whole: (
    <span className={PAPER}>
      <span className={`absolute inset-[3px] ${PICTURE}`} />
    </span>
  ),
  spread: (
    <span className="relative flex h-14 w-[86px] gap-[2px] overflow-hidden rounded-lg">
      <span className={`${PAPER} w-[calc(50%-1px)]`} />
      <span className={`${PAPER} w-[calc(50%-1px)]`} />
      <span className={`absolute inset-0 ${PICTURE}`} />
      <span className="absolute inset-y-0 left-1/2 w-[2px] -translate-x-1/2 bg-slate-900/20" />
    </span>
  ),
  grid: (
    <span className={PAPER}>
      <span className="absolute inset-1.5 grid grid-cols-2 gap-1">
        {[0, 1, 2, 3].map(i => <span key={i} className={`block ${PICTURE}`} />)}
      </span>
    </span>
  ),
  details: (
    <span className={PAPER}>
      <span className="absolute inset-1.5 flex flex-col gap-1">
        <span className="block h-1 w-2/3 rounded-full bg-slate-700" />
        <span className={`block h-5 ${PICTURE}`} />
        {line('90%')}
        {line('80%')}
        {line('60%')}
      </span>
    </span>
  ),
  words: (
    <span className={PAPER}>
      <span className="absolute inset-1.5 flex flex-col gap-1">
        <span className="mb-1 block h-1 w-2/3 rounded-full bg-slate-700" />
        {line('100%')}
        {line('90%')}
        {line('95%')}
        {line('75%')}
        {line('85%')}
      </span>
    </span>
  ),
};

/** The six ways a picture can sit on a page, each shown as a small diagram. */
export function LayoutPicker({ value, onChange }: { value: BookObjectLayout; onChange: (layout: BookObjectLayout) => void }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
      {BOOK_OBJECT_LAYOUTS.map(layout => {
        const on = layout === value;
        return (
          <button
            key={layout}
            type="button"
            aria-pressed={on}
            onClick={() => { if (!on) onChange(layout); }}
            className={`flex flex-col rounded-xl border p-2 text-left ${on
              ? isDark ? 'border-slate-100 bg-slate-800' : 'border-slate-800 bg-slate-100'
              : isDark ? 'border-slate-800 hover:bg-slate-800/60' : 'border-slate-200 hover:bg-slate-50'}`}
          >
            <span aria-hidden="true" className="flex h-14 items-center justify-center rounded-lg bg-slate-500/15">{SKETCH[layout]}</span>
            <span className={`mt-1.5 block text-xs font-medium ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t(`books.layouts.${layout}`)}</span>
          </button>
        );
      })}
    </div>
  );
}
