/**
 * The app's one search box: Cmd+K (Ctrl+K off a Mac) or the magnifier in the top bar, from any page. It reaches objects, nights,
 * pages, settings, actions and the sky catalog. The search boxes on the pages keep narrowing only the page they sit on.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactElement } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CalendarDays, CornerDownLeft, Search, Settings, X, Zap } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { getLibraryObjects, getLibraryObjectThumbnailUrl } from '../../lib/api/library';
import { getObservations } from '../../lib/api/observations';
import { exploreSearch } from '../../lib/api/explore';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { catalogItems, GO_TO_LIMITS, goToSections, matchLibrary, matchNights, type GoToItem } from '../../lib/goTo';
import { settingHref, useSettingsSearchEntries } from '../settings/useSettingsSearchEntries';
import { Modal } from '../ui/Modal';
import { Tip } from '../ui/Tip';

const isMac = () => /Mac|iPhone|iPad/i.test(navigator.platform);

/** A page or an action, with the icon the rest of the app gives it. */
export type GoToEntry = GoToItem & { icon?: ReactElement };

interface Props {
  pages: GoToEntry[];
  actions: GoToEntry[];
  isAdmin: boolean;
  siteId: string | null;
  buttonClassName: string;
}

export function GoTo({ buttonClassName, ...box }: Props) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || e.altKey || e.shiftKey || e.repeat) return;
      // On a Mac, Ctrl+K belongs to the text field: it deletes to the end of the line.
      if (isMac() ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      setOpen(wasOpen => {
        if (wasOpen) return false;
        // Another dialog has the person's attention, and leaving the page from under it could drop their work.
        return !document.querySelector('[role="dialog"][aria-modal="true"]');
      });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <Tip text={t('goTo.open', { shortcut: isMac() ? '⌘K' : 'Ctrl+K' })} describe={false} below className="inline-flex">
        <button type="button" onClick={() => setOpen(true)} aria-label={t('goTo.title')} aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K" className={buttonClassName}>
          <Search className="h-4 w-4" aria-hidden />
        </button>
      </Tip>
      {open && <GoToPalette {...box} onClose={() => setOpen(false)} />}
    </>
  );
}

function GoToPalette({ pages, actions, isAdmin, siteId, onClose }: Omit<Props, 'buttonClassName'> & { onClose: () => void }) {
  const { t } = useTranslation('common');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string | null>(null);

  // The same cache entries as the Library and Observations, so an open app answers at once.
  const { data: objects } = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 60_000 });
  const { data: observations } = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60_000 });
  const typed = query.trim();
  const [catalogQuery, setCatalogQuery] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => setCatalogQuery(typed), 200);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const catalogSearch = useQuery({
    queryKey: ['explore-search', catalogQuery, siteId, undefined, undefined, null],
    queryFn: () => exploreSearch(catalogQuery, { siteId }),
    enabled: catalogQuery.length >= 2,
    staleTime: 60_000,
  });

  const settingEntries = useSettingsSearchEntries(isAdmin);
  const settings = useMemo<GoToItem[]>(() => settingEntries.map(e => ({
    id: `setting:${e.key}`, kind: 'setting', title: e.label, subtitle: e.trail, keywords: e.keywords, to: settingHref(e),
  })), [settingEntries]);

  const sections = useMemo(() => {
    const own = matchLibrary(objects ?? [], typed);
    const shown = own.items.slice(0, GO_TO_LIMITS.object);
    return goToSections({
      query: typed,
      objects: own,
      nights: matchNights(observations ?? [], typed, objects),
      pages, actions, settings,
      // Rows for an earlier spelling would answer a question no longer asked.
      catalog: catalogQuery === typed ? catalogItems(catalogSearch.data?.results ?? [], objects ?? [], shown) : [],
    });
  }, [objects, observations, typed, pages, actions, settings, catalogQuery, catalogSearch.data]);

  const flat = useMemo(() => sections.flatMap(s => s.items), [sections]);
  const current = flat.find(i => i.id === picked) ?? flat[0];
  const waiting = typed.length >= 2 && (catalogQuery !== typed || catalogSearch.isFetching);

  const icons = useMemo(() => new Map([...pages, ...actions].map(e => [e.id, e.icon])), [pages, actions]);
  const pictures = useMemo(() => new Map((objects ?? []).map(o => [
    `object:${o.id}`, o.hasThumbnail === false ? null : getLibraryObjectThumbnailUrl(o.id, 64, 64, o.galleryImageVersion),
  ])), [objects]);

  function open(item: GoToItem) {
    onClose();
    if (item.to) navigate(item.to);
    else item.run?.();
  }

  function move(step: number) {
    if (!flat.length) return;
    const at = Math.max(0, flat.findIndex(i => i.id === current?.id));
    const next = flat[(at + step + flat.length) % flat.length];
    setPicked(next.id);
    listRef.current?.querySelector(`[data-go-to="${CSS.escape(next.id)}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function onKeyDown(e: ReactKeyboardEvent<HTMLInputElement>) {
    // Enter that accepts an input-method suggestion is not a choice from the list.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter' && current) { e.preventDefault(); open(current); }
  }

  const picture = (item: GoToItem) => {
    if (item.kind === 'object') return pictures.get(item.id);
    if (item.kind === 'catalog') return getCatalogThumbnailUrl(item.id.slice('catalog:'.length), undefined, 64, 64);
    return null;
  };
  const icon = (item: GoToItem) => icons.get(item.id)
    ?? (item.kind === 'night' ? <CalendarDays className="h-4 w-4" /> : item.kind === 'setting' ? <Settings className="h-4 w-4" /> : <Zap className="h-4 w-4" />);

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('goTo.title')}
      paddingClassName="p-2 sm:p-4"
      className={`flex max-h-[calc(100dvh-1rem)] w-full max-w-xl flex-col self-start overflow-hidden rounded-2xl border shadow-2xl sm:mt-[10vh] sm:max-h-[70vh] ${
        isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
      }`}
    >
      <div className={`flex shrink-0 items-center gap-3 border-b px-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <Search className="h-4 w-4 shrink-0 text-slate-500" aria-hidden />
        <input
          data-autofocus
          value={query}
          onChange={e => { setQuery(e.target.value); setPicked(null); listRef.current?.scrollTo({ top: 0 }); }}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={current ? `${listId}-${flat.indexOf(current)}` : undefined}
          aria-label={t('goTo.title')}
          placeholder={t('goTo.placeholder')}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          className={`h-14 min-w-0 flex-1 bg-transparent text-base outline-none ${isDark ? 'text-slate-100 placeholder:text-slate-500' : 'text-slate-900 placeholder:text-slate-500'}`}
        />
        <button
          type="button"
          onClick={onClose}
          aria-label={t('goTo.close')}
          className={`-mr-2 grid h-9 w-9 shrink-0 place-items-center rounded-lg transition-colors ${isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div ref={listRef} id={listId} role={flat.length ? 'listbox' : undefined} aria-label={t('goTo.results')} className="min-h-0 flex-1 overflow-y-auto p-2">
        {sections.map(section => (
          <div key={section.kind} role="group" aria-label={t(`goTo.sections.${section.kind}`)}>
            <div aria-hidden className="px-2.5 pb-1 pt-2 text-[0.6875rem] font-semibold text-slate-500">{t(`goTo.sections.${section.kind}`)}</div>
            {section.items.map(item => {
              const selected = item.id === current?.id;
              const src = picture(item);
              return (
                <div
                  key={item.id}
                  id={`${listId}-${flat.indexOf(item)}`}
                  data-go-to={item.id}
                  role="option"
                  aria-selected={selected}
                  onClick={() => open(item)}
                  onMouseMove={() => { if (!selected) setPicked(item.id); }}
                  className={`flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2.5 py-1.5 ${selected ? (isDark ? 'bg-slate-800' : 'bg-slate-100') : ''}`}
                >
                  <span className={`grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg ${isDark ? 'text-slate-400' : 'text-slate-500'}`} aria-hidden>
                    {src ? <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" onError={e => { e.currentTarget.style.visibility = 'hidden'; }} /> : icon(item)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm font-medium ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{item.title}</span>
                    {item.subtitle && <span className={`block truncate text-xs ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{item.subtitle}</span>}
                  </span>
                  {selected && <CornerDownLeft className="hidden h-4 w-4 shrink-0 text-slate-500 sm:block" aria-hidden />}
                </div>
              );
            })}
          </div>
        ))}
        {flat.length === 0 && (
          <p role="status" className="px-3 py-8 text-center text-sm text-slate-500">
            {waiting ? t('goTo.searching') : t('goTo.nothing', { query: typed })}
          </p>
        )}
      </div>
    </Modal>
  );
}
