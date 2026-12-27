import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { helpPassages, searchHelp, type HelpGuideId, type HelpHit } from '../../lib/helpSearch';

interface Props {
  isDark: boolean;
  /** Each guide's name, as the list of guides shows it. */
  titles: Record<HelpGuideId, string>;
  onSelect: (hit: HelpHit) => void;
}

/** Find a guide by any word in it. Works like the search in Settings, `/` included. */
export function HelpSearch({ isDark, titles, onSelect }: Props) {
  const { t, i18n } = useTranslation('help');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  // English stands in for a language that is not loaded, as it does on the page itself.
  const language = i18n.resolvedLanguage ?? 'en';
  const passages = useMemo(
    () => helpPassages(i18n.getResourceBundle(language, 'help') ?? i18n.getResourceBundle('en', 'help')),
    [i18n, language],
  );
  const hits = useMemo(() => searchHelp(passages, titles, query), [passages, titles, query]);

  useEffect(() => {
    function onKeyDown(ev: KeyboardEvent) {
      if (ev.key !== '/' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      const el = document.activeElement;
      if (el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      ev.preventDefault();
      inputRef.current?.focus();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(ev: PointerEvent) {
      if (!rootRef.current?.contains(ev.target as Node)) setOpen(false);
    }
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  function choose(hit: HelpHit) {
    onSelect(hit);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  }

  function onKeyDown(ev: ReactKeyboardEvent<HTMLInputElement>) {
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setOpen(true);
      setCursor(c => Math.max(0, Math.min(c + 1, hits.length - 1)));
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setCursor(c => Math.max(c - 1, 0));
    } else if (ev.key === 'Enter' && hits[cursor]) {
      ev.preventDefault();
      choose(hits[cursor]);
    } else if (ev.key === 'Escape') {
      if (query) setQuery('');
      else inputRef.current?.blur();
      setOpen(false);
    }
  }

  const showPanel = open && query.trim().length > 0;
  const optionId = (i: number) => `${listId}-${i}`;

  return (
    <div ref={rootRef} className="relative max-w-xl">
      <div className={`flex h-10 items-center gap-2 rounded-xl border px-3 transition-colors focus-within:ring-2 focus-within:ring-accent-500/40 ${
        isDark ? 'border-slate-800 bg-slate-900 text-slate-400' : 'border-slate-200 bg-white text-slate-500'
      }`}>
        <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
        <input
          ref={inputRef}
          value={query}
          onChange={ev => { setQuery(ev.target.value); setCursor(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={showPanel}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showPanel && hits[cursor] ? optionId(cursor) : undefined}
          aria-label={t('page.searchLabel')}
          placeholder={t('page.searchPlaceholder')}
          className={`min-w-0 flex-1 bg-transparent text-sm outline-none ${
            isDark ? 'text-slate-200 placeholder:text-slate-500' : 'text-slate-800 placeholder:text-slate-400'
          }`}
        />
        {query ? (
          <button
            type="button"
            onClick={() => { setQuery(''); inputRef.current?.focus(); }}
            aria-label={t('page.searchClear')}
            className="shrink-0 rounded-lg p-1 hover:text-accent-500"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        ) : (
          <kbd className={`hidden shrink-0 rounded-lg border px-1.5 text-[0.625rem] font-medium lg:block ${
            isDark ? 'border-slate-700 text-slate-400' : 'border-slate-200 text-slate-500'
          }`}>/</kbd>
        )}
      </div>

      {showPanel && hits.length === 0 && (
        <p role="status" className={`absolute inset-x-0 z-40 mt-1.5 rounded-xl border px-3 py-2.5 text-[0.8125rem] shadow-xl ${
          isDark ? 'border-slate-700 bg-slate-900 text-slate-400' : 'border-slate-200 bg-white text-slate-500'
        }`}>
          {t('page.searchNone')}
        </p>
      )}
      {showPanel && hits.length > 0 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('page.searchLabel')}
          className={`absolute inset-x-0 z-40 mt-1.5 max-h-96 overflow-y-auto rounded-xl border py-1 shadow-xl ${
            isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
          }`}
        >
          {hits.map((hit, i) => (
            <li
              key={hit.guide}
              id={optionId(i)}
              role="option"
              aria-selected={i === cursor}
              onClick={() => choose(hit)}
              onMouseEnter={() => setCursor(i)}
              className={`cursor-pointer px-3 py-2 ${i === cursor ? (isDark ? 'bg-slate-800' : 'bg-slate-100') : ''}`}
            >
              <span className={`block text-[0.8125rem] font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                {titles[hit.guide]}{hit.heading ? ` · ${hit.heading}` : ''}
              </span>
              <span className="block text-xs text-slate-500">{hit.snippet}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
