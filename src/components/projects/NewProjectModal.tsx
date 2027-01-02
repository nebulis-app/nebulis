import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2 } from 'lucide-react';
import { useMutateOnce } from '../../hooks/useMutateOnce';
import { useTheme } from '../../hooks/useTheme';
import { createProject, PROJECTS_QUERY_KEY, type ProjectDetail } from '../../lib/api/projects';
import { getLibraryObjects, getLibrarySessions } from '../../lib/api/library';
import { dateFromKey } from '../../lib/nightWindow';
import { formatDate } from '../../lib/formatLocale';
import { isDiscTarget } from '../../lib/solarObject';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Checkbox';
import { matchesObject } from '../../lib/dsoSearch';

interface Props {
  /** The object is already known (started from a row or a night); the picker is left out. */
  object?: { id: string; name: string };
  /** Start with only these nights ticked; every night otherwise. */
  initialNights?: string[];
  onClose: () => void;
  onCreated: (project: ProjectDetail) => void;
}

/** Name a project: an object, its nights, and whether later nights join by themselves. */
export function NewProjectModal({ object: fixed, initialNights, onClose, onCreated }: Props) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const ids = { search: useId(), name: useId() };
  const [picked, setPicked] = useState(fixed ?? null);
  const [search, setSearch] = useState('');
  const [typedName, setTypedName] = useState<string | null>(null);
  const [includeNew, setIncludeNew] = useState(true);
  /** Null until a night is ticked or cleared: the starting choice stands. */
  const [chosen, setChosen] = useState<Set<string> | null>(null);

  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, enabled: !fixed, staleTime: 5 * 60 * 1000 });
  const sessions = useQuery({
    queryKey: ['library-sessions', picked?.id],
    queryFn: () => getLibrarySessions(picked?.id ?? ''),
    enabled: !!picked,
  });
  const dates = (sessions.data ?? []).map(s => s.date).filter(Boolean).sort((a, b) => b.localeCompare(a));
  const selected = chosen ?? new Set(initialNights ?? dates);
  const all = dates.every(d => selected.has(d));

  const create = useMutation({
    mutationFn: () => createProject({
      objectId: picked?.id ?? '',
      name: typedName?.trim() || undefined,
      includeNewNights: includeNew,
      // Left out when every night is in, so a night that arrived since the list was read is not left behind.
      nights: all && !initialNights ? undefined : dates.filter(d => selected.has(d)),
    }),
    onSuccess: project => {
      void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      // A first project sets its object to "Processing".
      void queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      onCreated(project);
    },
  });
  const createOnce = useMutateOnce(create);

  const matches = (objects.data ?? [])
    .filter(o => !isDiscTarget(o.id))
    .filter(o => matchesObject(o, search) || o.id.toLowerCase().includes(search.trim().toLowerCase()))
    .slice(0, 50);

  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const label = `block text-xs font-medium ${quiet}`;
  const input = `w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
    isDark ? 'border-slate-700 bg-slate-800 text-slate-100' : 'border-slate-200 bg-white text-slate-800'
  }`;
  const box = `max-h-48 overflow-y-auto rounded-xl border ${isDark ? 'border-slate-700' : 'border-slate-200'}`;

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('newProject')}
      className={`mx-4 flex max-h-[90vh] w-full max-w-md flex-col rounded-3xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <form className="flex min-h-0 flex-col" onSubmit={e => { e.preventDefault(); if (picked && !sessions.isLoading) createOnce(); }}>
        <div className="min-h-0 space-y-4 overflow-y-auto p-6">
          <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('newProject')}</h2>

          {picked ? (
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className={label}>{t('form.object')}</span>
                <span className="text-sm">{picked.name}</span>
              </div>
              {!fixed && (
                <Button size="sm" variant="ghost" onClick={() => { setPicked(null); setChosen(null); }}>{t('form.change')}</Button>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <label className={label} htmlFor={ids.search}>{t('form.object')}</label>
              <input id={ids.search} className={input} value={search} placeholder={t('form.search')} onChange={e => setSearch(e.target.value)} />
              <ul className={box}>
                {matches.map(o => (
                  <li key={o.id}>
                    <button
                      type="button"
                      onClick={() => setPicked({ id: o.id, name: o.name || o.id })}
                      className={`flex w-full items-baseline gap-2 px-3 py-2 text-left text-sm focus:outline-none ${isDark ? 'hover:bg-slate-800 focus-visible:bg-slate-800' : 'hover:bg-slate-100 focus-visible:bg-slate-100'}`}
                    >
                      <span>{o.name || o.id}</span>
                      {o.name && o.name !== o.id && <span className={`text-xs ${quiet}`}>{o.id}</span>}
                    </button>
                  </li>
                ))}
                {objects.isSuccess && matches.length === 0 && <li className={`px-3 py-2 text-sm ${quiet}`}>{t('form.noMatch')}</li>}
              </ul>
            </div>
          )}

          {picked && (
            <>
              <div className="space-y-1">
                <label className={label} htmlFor={ids.name}>{t('form.name')}</label>
                <input id={ids.name} className={input} maxLength={120} value={typedName ?? picked.name} onChange={e => setTypedName(e.target.value)} />
              </div>

              <fieldset className="space-y-2">
                <div className="flex items-center justify-between">
                  <legend className={label}>{t('form.nights')}</legend>
                  {dates.length > 1 && (
                    <div className="flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setChosen(new Set(dates))}>{t('form.selectAll')}</Button>
                      <Button size="sm" variant="ghost" onClick={() => setChosen(new Set())}>{t('form.selectNone')}</Button>
                    </div>
                  )}
                </div>
                {sessions.isLoading ? <Loader2 className={`h-4 w-4 animate-spin ${quiet}`} /> : dates.length === 0 ? (
                  <p className={`text-sm ${quiet}`}>{t('form.noNights')}</p>
                ) : (
                  <ul className={box}>
                    {dates.map(date => (
                      <li key={date}>
                        <Checkbox
                          className="w-full rounded-lg px-3 py-1.5 tabular-nums"
                          checked={selected.has(date)}
                          onChange={() => {
                            const next = new Set(selected);
                            if (!next.delete(date)) next.add(date);
                            setChosen(next);
                          }}
                        >
                          {formatDate(dateFromKey(date), { day: 'numeric', month: 'short', year: 'numeric' })}
                        </Checkbox>
                      </li>
                    ))}
                  </ul>
                )}
              </fieldset>

              <Checkbox checked={includeNew} onChange={setIncludeNew} hint={t('form.includeNewHint')}>
                <span className="block text-sm">{t('form.includeNew')}</span>
              </Checkbox>
            </>
          )}
          {create.isError && <p role="alert" className="text-sm text-red-500">{t('saveFailed')}</p>}
        </div>
        <div className={`flex justify-end gap-2 border-t px-6 py-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <Button variant="ghost" onClick={onClose}>{t('form.cancel')}</Button>
          <Button type="submit" disabled={!picked || sessions.isLoading || create.isPending}>{t('form.create')}</Button>
        </div>
      </form>
    </Modal>
  );
}
