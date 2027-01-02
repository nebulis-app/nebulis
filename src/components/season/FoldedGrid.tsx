import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { buttonClass } from '../ui/buttonClass';
import { useTheme } from '../../hooks/useTheme';

/** A section of tiles that opens with the first few. The rest are not in the page, nor their pictures loaded, until asked for. */
export function FoldedGrid<T>({ id, title, all, first, showAll, gridClass, children }: {
  id: string;
  title: string;
  all: T[];
  first: T[];
  /** The button's label while folded. */
  showAll: string;
  gridClass: string;
  children: (item: T) => ReactNode;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  const section = useRef<HTMLElement>(null);
  const toggle = () => {
    // Folding takes away most of what is above the button, so bring the section back into view.
    if (open) section.current?.scrollIntoView({ block: 'start' });
    setOpen(!open);
  };
  return (
    <section ref={section} aria-labelledby={id} className="space-y-3">
      <h2 id={id} className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{title}</h2>
      <div className={`grid gap-3 ${gridClass}`}>{(open ? all : first).map(children)}</div>
      {first.length < all.length && (
        <button type="button" aria-expanded={open} onClick={toggle} className={buttonClass('secondary', 'md', isDark, 'print:hidden')}>
          {open ? t('season.showFewer') : showAll}
        </button>
      )}
    </section>
  );
}
