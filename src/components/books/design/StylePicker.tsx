import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../hooks/useTheme';
import { BOOK_STYLES, type BookStyle } from '../../../lib/bookDesign';

const line = (w: string, className = 'bg-slate-400') => <span className={`block h-[2px] rounded-full ${className}`} style={{ width: w }} />;
const leaf = (dark: boolean, children: ReactNode) => <span className={`relative block h-14 w-11 overflow-hidden ${dark ? 'bg-slate-950' : 'bg-white'}`}>{children}</span>;
const PICTURE = 'bg-linear-to-br from-indigo-500 via-rose-400 to-slate-900';

/** Two facing pages of each style, drawn small. */
const SKETCH: Record<BookStyle, ReactNode> = {
  photo: <>{leaf(true, <span className={`absolute inset-0 ${PICTURE}`} />)}{leaf(true, <span className="absolute inset-0 flex flex-col gap-1 p-2"><span className="block h-1 w-4/5 rounded-full bg-slate-100" />{line('70%')}<span className="mt-auto" />{line('50%', 'bg-slate-600')}</span>)}</>,
  record: <>{leaf(false, <span className="absolute inset-0 flex flex-col gap-1 p-1.5"><span className="block h-1 w-3/5 rounded-full bg-slate-800" /><span className={`block h-5 ${PICTURE}`} />{line('90%')}{line('80%')}{line('90%')}</span>)}{leaf(false, <span className="absolute inset-0 flex flex-col gap-1 p-1.5">{[0, 1, 2, 3, 4, 5].map(i => <span key={i}>{line('100%')}</span>)}</span>)}</>,
  album: <>{[0, 1].map(k => <span key={k}>{leaf(false, <span className="absolute inset-0 grid grid-cols-2 content-center gap-1 p-1.5">{[0, 1, 2, 3].map(i => <span key={i} className={`block aspect-square ${PICTURE}`} />)}</span>)}</span>)}</>,
};

/** The three looks a book can start from. Picking one sets the choices below it; the words, pictures and crops stay. */
export function StylePicker({ value, onPick }: { value: BookStyle; onPick: (style: BookStyle) => void }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  return (
    <div role="group" aria-label={t('books.design.style')} className="grid gap-3 sm:grid-cols-3">
      {BOOK_STYLES.map(style => {
        const on = style === value;
        return (
          <button
            key={style}
            type="button"
            aria-pressed={on}
            onClick={() => { if (!on) onPick(style); }}
            className={`flex flex-col rounded-2xl border p-3 text-left ${on
              ? isDark ? 'border-slate-100 bg-slate-800' : 'border-slate-800 bg-slate-100'
              : isDark ? 'border-slate-800 hover:bg-slate-800/60' : 'border-slate-200 hover:bg-slate-50'}`}
          >
            <span aria-hidden="true" className="flex justify-center gap-px rounded-lg bg-slate-500/20 py-3">{SKETCH[style]}</span>
            <span className={`mt-2.5 block text-sm font-medium ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t(`books.styles.${style}`)}</span>
            <span className={`mt-0.5 block text-xs leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t(`books.styles.${style}Hint`)}</span>
          </button>
        );
      })}
    </div>
  );
}
