/**
 * Which filter a night was shot through, with an admin popover to set it by hand (nebulis-app/nebulis#216).
 *
 * A one-shot-color camera with a clip-in filter (an Optolong L-eNhance, an L-Synergy) writes no FILTER card, or the
 * same one for both, so the night shows the files' filter, or none. The filter set here replaces it for every light
 * of the night: integration per filter, goals, the stacking plan and the FILTER card of the copies an export or the
 * PixInsight connector hands out. The library's files are not changed. The same filter can go on other nights of the
 * object at once.
 *
 * Styled like TelescopeChip, beside it in the session hero: glass on the photograph, a solid popover.
 */
import { useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Filter, Pencil } from 'lucide-react';
import { Tip } from '../ui/Tip';
import { Checkbox } from '../ui/Checkbox';
import { useClickOutside } from '../../hooks/useClickOutside';
import { getFilterAliases, getLibrarySessions, setNightFilter } from '../../lib/api/library';
import { listGear } from '../../lib/api/gear';
import { filterSuggestions } from '../../lib/nightFilter';

const MAX_FILTER_LENGTH = 64;

export function FilterChip({
  objectId,
  date,
  isAdmin,
  override,
  fileFilters,
}: {
  objectId: string;
  date: string;
  isAdmin: boolean;
  /** The filter set by hand for the night, null when its files decide. */
  override: string | null;
  /** The filters the night's sub-frames name, as Nebulis names them. */
  fileFilters: string[];
}) {
  const { t } = useTranslation('observations');
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(override ?? '');
  const [others, setOthers] = useState<Set<string>>(new Set());
  const wrapRef = useRef<HTMLSpanElement>(null);
  useClickOutside(wrapRef, () => setOpen(false), { enabled: open, closeOnEscape: true });

  const sessions = useQuery({ queryKey: ['library-sessions', objectId], queryFn: () => getLibrarySessions(objectId), enabled: open });
  const gear = useQuery({ queryKey: ['gear'], queryFn: listGear, enabled: open, staleTime: 60_000 });
  const aliases = useQuery({ queryKey: ['filter-aliases'], queryFn: getFilterAliases, enabled: open, staleTime: 60_000 });
  const suggestions = useMemo(() => filterSuggestions(
    (gear.data ?? []).filter(g => g.kind === 'filter' && !g.archivedAt).map(g => g.name),
    (aliases.data ?? []).map(a => a.canonical),
    fileFilters,
  ), [gear.data, aliases.data, fileFilters]);
  const otherNights = useMemo(() => (sessions.data ?? []).filter(s => s.date !== date && s.date !== 'unknown'), [sessions.data, date]);

  const save = useMutation({
    mutationFn: (filter: string | null) => setNightFilter(objectId, [date, ...others], filter),
    onSuccess: () => {
      setOpen(false);
      setOthers(new Set());
      queryClient.invalidateQueries({ queryKey: ['observation', objectId] });
      queryClient.invalidateQueries({ queryKey: ['observations'] });
      queryClient.invalidateQueries({ queryKey: ['library-sessions', objectId] });
      queryClient.invalidateQueries({ queryKey: ['integration'] });
      queryClient.invalidateQueries({ queryKey: ['integration-by-filter'] });
      queryClient.invalidateQueries({ queryKey: ['integration-filters'] });
      queryClient.invalidateQueries({ queryKey: ['integration-progress'] });
      queryClient.invalidateQueries({ queryKey: ['stacking-plan'] });
    },
  });

  const fromFiles = fileFilters.length > 0 ? fileFilters.join(' / ') : null;
  const label = override ?? fromFiles;
  if (!label && !isAdmin) return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  const toggle = (d: string) => setOthers(prev => {
    const next = new Set(prev);
    if (next.has(d)) next.delete(d); else next.add(d);
    return next;
  });

  return (
    <span ref={wrapRef} className="relative inline-flex items-center" data-testid="night-filter-chip">
      <Tip
        text={override ? t('observationDetail.filterChip.setByHand') : fromFiles ? t('observationDetail.filterChip.fromFiles') : t('observationDetail.filterChip.noneInFiles')}
        describe={false}
        className="inline-flex"
      >
        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-2.5 py-1 text-[0.75rem] font-medium text-white/80 ring-1 ring-inset ring-white/15">
          <Filter className="h-3 w-3 text-white/50" aria-hidden="true" />
          {label ?? <span className="text-white/50">{t('observationDetail.filterChip.none')}</span>}
        </span>
      </Tip>

      {isAdmin && (
        <Tip text={t('observationDetail.filterChip.editTitle')} describe={false} className="ml-1 inline-flex">
          <button
            type="button"
            onClick={() => { setValue(override ?? ''); setOpen(o => !o); }}
            aria-label={t('observationDetail.filterChip.editTitle')}
            aria-haspopup="dialog"
            aria-expanded={open}
            className="rounded-lg p-1 text-white/40 transition hover:bg-white/10 hover:text-white
              focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
          >
            <Pencil className="h-3 w-3" />
          </button>
        </Tip>
      )}

      {open && (
        <div role="dialog" aria-label={t('observationDetail.filterChip.editTitle')}
          className="absolute left-0 top-full z-30 mt-1.5 w-80 rounded-xl border border-slate-700 bg-slate-900 p-3 text-xs text-slate-300 shadow-2xl">
          <div className="text-[0.6875rem] font-semibold text-slate-500">{t('observationDetail.filterChip.title')}</div>
          <p className="mt-1 leading-relaxed text-slate-400">{t('observationDetail.filterChip.explain')}</p>
          <p className="mt-1.5 text-slate-500">
            {fromFiles ? t('observationDetail.filterChip.filesSay', { filters: fromFiles }) : t('observationDetail.filterChip.noneInFiles')}
          </p>
          <input
            value={value}
            onChange={e => setValue(e.target.value)}
            maxLength={MAX_FILTER_LENGTH}
            list={`night-filter-suggestions-${date}`}
            placeholder={t('observationDetail.filterChip.placeholder')}
            aria-label={t('observationDetail.filterChip.title')}
            className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100
              placeholder:text-slate-600 focus:border-accent-500 focus:outline-none"
          />
          <datalist id={`night-filter-suggestions-${date}`}>
            {suggestions.map(s => <option key={s} value={s} />)}
          </datalist>

          {otherNights.length > 0 && (
            <div className="mt-3">
              <div className="flex items-center justify-between">
                <span className="text-[0.6875rem] font-semibold text-slate-500">{t('observationDetail.filterChip.alsoFor')}</span>
                <button
                  type="button"
                  onClick={() => setOthers(new Set(otherNights.filter(s => !s.filterOverride).map(s => s.date)))}
                  className="text-[0.6875rem] text-accent-500 hover:text-accent-400"
                >
                  {t('observationDetail.filterChip.pickUnset')}
                </button>
              </div>
              <div className="mt-1 max-h-40 overflow-y-auto rounded-lg border border-slate-800">
                {otherNights.map(s => (
                  <div key={s.date} className="flex items-center gap-2 px-2 py-1 hover:bg-slate-800">
                    <Checkbox checked={others.has(s.date)} onChange={() => toggle(s.date)} className="flex-1">
                      <span className="tabular-nums">{s.date}</span>
                    </Checkbox>
                    <span className="truncate text-slate-500">{s.filterOverride ?? ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-3 flex items-center justify-end gap-2">
            {override && (
              <button
                type="button"
                onClick={() => save.mutate(null)}
                disabled={save.isPending}
                className="rounded-lg px-2.5 py-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200 disabled:opacity-50"
              >
                {t('observationDetail.filterChip.clear')}
              </button>
            )}
            <button
              type="button"
              onClick={() => save.mutate(trimmed)}
              disabled={save.isPending || trimmed === '' || (trimmed === override && others.size === 0)}
              className="rounded-lg bg-accent-500 px-3 py-1.5 font-medium text-slate-950 transition hover:bg-accent-400 disabled:opacity-50"
            >
              {others.size > 0 ? t('observationDetail.filterChip.saveMany', { count: others.size + 1 }) : t('observationDetail.filterChip.save')}
            </button>
          </div>
          {save.isError && <div className="mt-1 text-[0.6875rem] text-red-400">{t('observationDetail.filterChip.failed')}</div>}
        </div>
      )}
    </span>
  );
}
