import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { moved } from '../../../lib/bookDesign';
import { Checkbox } from '../../ui/Checkbox';
import { Tip } from '../../ui/Tip';
import { getLabelClass } from '../../ui/formClasses';
import { pageName } from '../../print/book/pageNames';

/** The pages before or after the objects: ticked ones print, in this order; `more` holds what a page needs once ticked. */
export function PageList<P extends string>({ label, all, value, onChange, more }: {
  label: string; all: readonly P[]; value: P[]; onChange: (pages: P[]) => void; more: (page: P) => ReactNode;
}) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const rows = [...value, ...all.filter(p => !value.includes(p))];
  const icon = `flex h-9 w-9 items-center justify-center rounded-lg disabled:opacity-30 ${isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'}`;
  return (
    <div role="group" aria-label={label}>
      <p className={getLabelClass(isDark)}>{label}</p>
      <ul className={`divide-y rounded-xl border ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'}`}>
        {rows.map(page => {
          const at = value.indexOf(page);
          const name = pageName(page, t);
          const move = (by: -1 | 1, Icon: typeof ArrowUp, words: string) => (
            <Tip text={words} describe={false} className="inline-flex">
              <button type="button" className={icon} aria-label={words} disabled={at + by < 0 || at + by >= value.length} onClick={() => onChange(moved(value, at, by))}><Icon className="h-4 w-4" aria-hidden="true" /></button>
            </Tip>
          );
          return (
            <li key={page} className="px-3 py-1">
              <div className="flex min-h-10 items-center justify-between gap-2">
                <Checkbox checked={at >= 0} onChange={on => onChange(on ? [...value, page] : value.filter(p => p !== page))}>{name}</Checkbox>
                {at >= 0 && value.length > 1 && <span className="flex">{move(-1, ArrowUp, t('books.moveEarlier', { name }))}{move(1, ArrowDown, t('books.moveLater', { name }))}</span>}
              </div>
              {at >= 0 && more(page) && <div className="pb-3">{more(page)}</div>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
