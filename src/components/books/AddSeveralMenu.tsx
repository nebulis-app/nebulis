import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, ListPlus, Loader2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../ui/Button';
import { CATALOG_LIST } from '../../lib/catalogMeta';

type View = 'root' | 'catalog' | 'year';

const rowClass = (isDark: boolean) => `flex min-h-10 w-full items-center gap-3 px-4 py-2 text-left text-sm transition-colors focus-visible:outline-none ${
  isDark ? 'text-slate-300 hover:bg-slate-800 focus-visible:bg-slate-800' : 'text-slate-700 hover:bg-slate-100 focus-visible:bg-slate-100'
}`;

function Row({ isDark, onClick, deeper = false, children }: { isDark: boolean; onClick: () => void; deeper?: boolean; children: ReactNode }) {
  return (
    <button type="button" className={`${rowClass(isDark)} justify-between`} onClick={onClick}>
      {children}
      {deeper && <ChevronRight className="h-4 w-4 shrink-0 opacity-60" aria-hidden="true" />}
    </button>
  );
}

function BackRow({ isDark, onClick, children }: { isDark: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`${rowClass(isDark)} border-b font-medium ${isDark ? 'border-slate-800' : 'border-slate-200'}`} onClick={onClick}>
      <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
      {children}
    </button>
  );
}

/** One button for every way of adding many objects at once: everything imaged, a catalog or a year. */
export function AddSeveralMenu({ years, pending, onAll, onCatalog, onYear }: {
  years: string[];
  pending: boolean;
  onAll: () => void;
  onCatalog: (id: string) => void;
  onYear: (year: string) => void;
}) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const [view, setView] = useState<View | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = view !== null;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setView(null); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setView(null);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Opening, and moving between the levels, puts the keyboard on the first row.
  useEffect(() => {
    if (view) panel.current?.querySelector('button')?.focus();
  }, [view]);

  const pick = (action: () => void) => {
    setView(null);
    trigger.current?.focus();
    action();
  };
  const onListKey = (e: React.KeyboardEvent) => {
    const rows = [...(panel.current?.querySelectorAll('button') ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === 'ArrowDown' ? (at + 1) % rows.length
      : e.key === 'ArrowUp' ? (at - 1 + rows.length) % rows.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    rows[next]?.focus();
  };

  return (
    <div ref={root} className="relative w-fit">
      <Button ref={trigger} variant="secondary" aria-expanded={open} aria-haspopup="true" disabled={pending} onClick={() => setView(open ? null : 'root')}>
        {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <ListPlus className="h-4 w-4" aria-hidden="true" />}
        {t('books.addSeveral')}
      </Button>
      {view && (
        <div
          ref={panel}
          onKeyDown={onListKey}
          className={`absolute left-0 top-full z-30 mt-2 max-h-80 w-72 max-w-[calc(100vw-4rem)] overflow-y-auto rounded-2xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
        >
          {view === 'root' && (
            <>
              <Row isDark={isDark} onClick={() => pick(onAll)}>{t('books.addAll')}</Row>
              <Row isDark={isDark} onClick={() => setView('catalog')} deeper>{t('books.fromCatalog')}</Row>
              {years.length > 0 && <Row isDark={isDark} onClick={() => setView('year')} deeper>{t('books.fromYear')}</Row>}
            </>
          )}
          {view === 'catalog' && (
            <>
              <BackRow isDark={isDark} onClick={() => setView('root')}>{t('books.fromCatalog')}</BackRow>
              {CATALOG_LIST.map(c => <Row key={c.id} isDark={isDark} onClick={() => pick(() => onCatalog(c.id))}>{t(c.labelKey)}</Row>)}
            </>
          )}
          {view === 'year' && (
            <>
              <BackRow isDark={isDark} onClick={() => setView('root')}>{t('books.fromYear')}</BackRow>
              {years.map(y => <Row key={y} isDark={isDark} onClick={() => pick(() => onYear(y))}><span className="tabular-nums">{y}</span></Row>)}
            </>
          )}
        </div>
      )}
    </div>
  );
}
