/**
 * Choosing a time zone: a box that looks like a dropdown and opens a searchable list, each zone with its
 * offset from UTC today. Search by city, region or offset ("-6"). The native dropdown was not enough here:
 * there are over 400 zones and it cannot be searched by offset.
 *
 * The value is the IANA name ("America/Chicago"), never an offset, so daylight saving is followed by itself.
 * TimeZoneNote says when the offset next changes.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useClickOutside } from '../../hooks/useClickOutside';
import { formatDate } from '../../lib/formatLocale';
import {
  browserTimeZone, formatUtcOffset, matchTimeZones, nextOffsetChange, timeZoneChoices, utcOffsetMinutes,
} from '../../lib/timeZones';
import { selectChevronClass, selectClass } from './selectClass';

const shown = (zone: string) => zone.replace(/_/g, ' ');

interface Place { left: number; width: number; top?: number; bottom?: number; maxHeight: number }

/** Under the box, or over it when there is clearly more room there. Never past the edge of the screen. */
function placeFor(box: DOMRect): Place {
  const margin = 8;
  const width = Math.min(Math.max(box.width, 320), window.innerWidth - margin * 2);
  const left = Math.max(margin, Math.min(box.right - width, window.innerWidth - width - margin));
  const below = window.innerHeight - box.bottom - margin * 2;
  const above = box.top - margin * 2;
  if (below >= 280 || below >= above) {
    return { left, width, top: box.bottom + 4, maxHeight: Math.min(360, below) };
  }
  return { left, width, bottom: window.innerHeight - box.top + 4, maxHeight: Math.min(360, above) };
}

export function TimeZonePicker({
  id,
  label,
  value,
  onChange,
  invalid = false,
  disabled = false,
  className = '',
}: {
  id?: string;
  /** The name of the setting, read out together with the chosen zone. */
  label: string;
  value: string;
  onChange: (zone: string) => void;
  invalid?: boolean;
  /** Shows the choice without letting it change. */
  disabled?: boolean;
  /** Sizes the box, as on ui/Select: it fills its container by default; pass `w-auto` to fit the value. */
  className?: string;
}) {
  const { t } = useTranslation('settings');
  const { isDark } = useTheme();
  const listId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const open = place !== null;
  // Set when the list should scroll to the active row: on opening and on keyboard moves, never under the mouse.
  const scrollTo = useRef<ScrollLogicalPosition | null>(null);
  const browserZone = browserTimeZone();

  const choices = useMemo(
    () => (open ? timeZoneChoices({ browserZone, value, now: new Date() }) : []),
    [open, browserZone, value],
  );
  // "Not chosen" is a row of its own so a choice can be undone; a search is for zones only.
  const rows = useMemo(() => {
    const matches: { zone: string; offsetMinutes: number }[] = matchTimeZones(choices, query);
    return query.trim() === '' && value !== '' ? [{ zone: '', offsetMinutes: 0 }, ...matches] : matches;
  }, [choices, query, value]);

  function show() {
    const box = buttonRef.current?.getBoundingClientRect();
    if (!box) return;
    const all = timeZoneChoices({ browserZone, value, now: new Date() });
    const chosen = all.findIndex(c => c.zone === value);
    setQuery('');
    // The "Not chosen" row sits above the zones whenever something is chosen.
    setActive(chosen < 0 ? 0 : chosen + 1);
    scrollTo.current = 'center';
    setPlace(placeFor(box));
  }

  function close(refocus: boolean) {
    setPlace(null);
    if (refocus) buttonRef.current?.focus();
  }

  function pick(zone: string) {
    onChange(zone);
    close(true);
  }

  useClickOutside([buttonRef, popoverRef], () => setPlace(null), { enabled: open });

  // The list is fixed to the screen (a settings panel or a dialog would clip it), so it follows its box.
  useEffect(() => {
    if (!open) return;
    function follow() {
      const box = buttonRef.current?.getBoundingClientRect();
      if (box) setPlace(placeFor(box));
    }
    function onScroll(e: Event) {
      if (e.target instanceof Node && popoverRef.current?.contains(e.target)) return;
      follow();
    }
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open || !scrollTo.current) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: scrollTo.current });
    scrollTo.current = null;
  }, [open, active, listId]);

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    const last = rows.length - 1;
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) scrollTo.current = 'nearest';
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, last)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(Math.max(last, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[active]) pick(rows[active].zone); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); }
    // Back to the box first, so Tab carries on from where the person was.
    else if (e.key === 'Tab') close(true);
  }

  const offset = value === '' ? '' : formatUtcOffset(utcOffsetMinutes(value, new Date()));
  const text = value === '' ? t('timeZonePicker.notChosen') : shown(value);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <div className={`relative ${/(^|\s)w-auto(\s|$)/.test(className) ? 'inline-block max-w-full' : 'w-full'} ${className}`}>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${label}: ${text}${offset ? `, ${offset}` : ''}`}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); show(); }
        }}
        className={`${selectClass('md', isDark)} flex items-center gap-2 text-left ${invalid ? '!border-red-500' : ''}`}
      >
        <span className="min-w-0 flex-1 truncate">{text}</span>
        {offset && <span className={`shrink-0 text-xs tabular-nums ${muted}`}>{offset}</span>}
      </button>
      <ChevronDown aria-hidden className={selectChevronClass('md', isDark)} />

      {place && createPortal(
        <div
          ref={popoverRef}
          // Above a dialog (the site editor, itself stacked over the site manager).
          className={`fixed z-[110] flex flex-col overflow-hidden rounded-2xl border shadow-2xl ${
            isDark ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-slate-200 bg-white text-slate-900'
          }`}
          style={place}
        >
          <div className={`relative border-b p-2 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
            <Search aria-hidden className={`pointer-events-none absolute left-5 top-1/2 h-4 w-4 -translate-y-1/2 ${muted}`} />
            <input
              // Opening the list is asking to search it.
              autoFocus
              type="text"
              role="combobox"
              aria-expanded
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={rows[active] ? `${listId}-${active}` : undefined}
              aria-label={t('timeZonePicker.search')}
              placeholder={t('timeZonePicker.search')}
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={e => { setQuery(e.target.value); setActive(0); scrollTo.current = 'nearest'; }}
              onKeyDown={onKeyDown}
              className={`h-10 w-full rounded-xl border pl-10 pr-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/30 ${
                isDark ? 'border-slate-700/80 bg-slate-800/80 placeholder-slate-500' : 'border-slate-200 bg-white placeholder-slate-500'
              }`}
            />
          </div>
          <ul id={listId} role="listbox" aria-label={label} className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1">
            {rows.map((row, i) => (
              <li
                key={row.zone || 'not-chosen'}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={row.zone === value}
                onMouseMove={() => setActive(i)}
                // Keeps the focus in the search box until the click lands.
                onMouseDown={e => e.preventDefault()}
                onClick={() => pick(row.zone)}
                className={`flex min-h-9 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm ${
                  i === active || row.zone === value ? (isDark ? 'bg-slate-800' : 'bg-slate-100') : ''
                }`}
              >
                <span className="min-w-0 flex-1 truncate">
                  {row.zone === '' ? t('timeZonePicker.notChosen') : shown(row.zone)}
                  {row.zone !== '' && row.zone === browserZone && (
                    <span className={`ml-2 text-xs ${muted}`}>{t('timeZonePicker.thisBrowser')}</span>
                  )}
                </span>
                {row.zone !== '' && <span className={`shrink-0 text-xs tabular-nums ${muted}`}>{formatUtcOffset(row.offsetMinutes)}</span>}
                <Check aria-hidden className={`h-4 w-4 shrink-0 ${row.zone === value ? '' : 'invisible'}`} />
              </li>
            ))}
          </ul>
          {rows.length === 0 && <p className={`px-4 py-6 text-center text-sm ${muted}`}>{t('timeZonePicker.noResults')}</p>}
        </div>,
        document.body,
      )}
    </div>
  );
}

/** "UTC−6 now, UTC−5 from March 14." Nothing for a zone whose offset never changes. */
export function TimeZoneNote({ zone, className }: { zone: string; className?: string }) {
  const { t } = useTranslation('settings');
  const now = new Date();
  const change = zone === '' ? null : nextOffsetChange(zone, now);
  if (!change) return null;
  return (
    <p className={className}>
      {t('timeZonePicker.change', {
        now: formatUtcOffset(utcOffsetMinutes(zone, now)),
        next: formatUtcOffset(change.offsetMinutes),
        date: formatDate(change.at, { month: 'long', day: 'numeric', timeZone: zone }),
      })}
    </p>
  );
}
