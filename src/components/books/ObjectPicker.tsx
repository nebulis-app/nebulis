import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getInputClass } from '../ui/formClasses';

export interface PickableObject {
  id: string;
  name: string;
  catalogId?: string | null;
  aliases?: string[] | null;
  nicknames?: string[] | null;
}

/** A search field with a dropdown of the library objects that match. Picking a row adds it. */
export function ObjectPicker({ objects, onPick }: { objects: PickableObject[]; onPick: (id: string) => void }) {
  const { t } = useTranslation('catalogs');
  const { isDark } = useTheme();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();

  const matches = useMemo(() => {
    const words = text.trim().toLowerCase();
    if (!words) return [];
    return objects.filter(o => [o.name, o.catalogId, ...(o.aliases ?? []), ...(o.nicknames ?? [])].some(s => s?.toLowerCase().includes(words)));
  }, [text, objects]);
  const show = open && text.trim().length > 0;

  useEffect(() => {
    if (!show) return;
    const onDown = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [show]);

  useEffect(() => {
    if (active >= 0) list.current?.children[active]?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  const pick = (o: PickableObject) => {
    onPick(o.id);
    setText('');
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const n = matches.length;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive(a => (n === 0 ? -1 : (a + 1) % n));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setActive(a => (n === 0 ? -1 : a <= 0 ? n - 1 : a - 1));
    } else if (e.key === 'Escape') {
      if (show) { setOpen(false); setActive(-1); } else setText('');
    } else if (e.key === 'Enter' && show) {
      e.preventDefault();
      const match = matches[active < 0 ? 0 : active];
      if (match) pick(match);
    }
  };

  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <div ref={root} className="relative" onBlur={e => { if (!root.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <label className="sr-only" htmlFor="book-search">{t('books.search')}</label>
      <Search className={`pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 ${quiet}`} aria-hidden="true" />
      <input
        id="book-search"
        type="text"
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={show && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        spellCheck={false}
        className={`${getInputClass(isDark)} !pl-11`}
        placeholder={t('books.search')}
        value={text}
        onChange={e => { setText(e.target.value); setOpen(true); setActive(-1); }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      {show && (
        <div
          className={`absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
          // A press on the list must not take focus from the field, or the blur closes it before the click lands.
          onMouseDown={e => e.preventDefault()}
        >
          <ul id={listId} ref={list} role="listbox" aria-label={t('books.searchResults')} className="max-h-72 overflow-y-auto">
            {matches.map((o, i) => (
              <li
                key={o.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(o)}
                className={`flex min-h-10 cursor-pointer items-center gap-2 px-4 py-2 text-sm ${i === active ? (isDark ? 'bg-slate-800' : 'bg-slate-100') : ''}`}
              >
                <span className={`min-w-0 truncate ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{o.name}</span>
                {o.catalogId && o.catalogId !== o.name && <span className={`shrink-0 text-xs ${quiet}`}>{o.catalogId}</span>}
              </li>
            ))}
          </ul>
          {matches.length === 0 && <p role="status" className={`px-4 py-3 text-sm ${quiet}`}>{t('books.noMatches')}</p>}
        </div>
      )}
    </div>
  );
}
