import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Loader2, Plus } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { listProjects, PROJECTS_QUERY_KEY, setProjectNights } from '../../lib/api/projects';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { NewProjectModal } from './NewProjectModal';

interface Props {
  objectId: string;
  objectName: string;
  dates: string[];
  onClose: () => void;
}

/** Put nights of one object into a project. With no project yet it goes straight to a new one holding them. */
export function AddToProjectModal({ objectId, objectName, dates, onClose }: Props) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const projects = useQuery({ queryKey: [...PROJECTS_QUERY_KEY, 'object', objectId], queryFn: () => listProjects(objectId) });
  const add = useMutation({
    mutationFn: (id: string) => setProjectNights(id, dates, true),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });

  const none = projects.isSuccess && projects.data.length === 0;
  if (creating || none) {
    return (
      <NewProjectModal
        object={{ id: objectId, name: objectName }}
        initialNights={dates}
        onClose={onClose}
        onCreated={onClose}
      />
    );
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('addTo.title')}
      className={`mx-4 w-full max-w-sm rounded-3xl border p-6 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
    >
      <h2 className={`mb-3 font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('addTo.title')}</h2>
      {projects.isError && <p role="alert" className="text-sm text-red-500">{t('loadFailed')}</p>}
      {projects.isLoading && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}
      <ul className="max-h-64 space-y-1 overflow-y-auto">
        {(projects.data ?? []).map(p => (
          <li key={p.id} className="flex items-center justify-between gap-3 py-1">
            <Link to={`/projects/${p.id}`} onClick={onClose} className="min-w-0 truncate text-sm font-medium hover:underline">{p.name}</Link>
            {dates.every(d => p.nights.includes(d)) ? (
              <span className={`shrink-0 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('addTo.inProject')}</span>
            ) : (
              <Button size="sm" variant="secondary" disabled={add.isPending} onClick={() => add.mutate(p.id)}>{t('addTo.add')}</Button>
            )}
          </li>
        ))}
      </ul>
      {add.isError && <p role="alert" className="mt-2 text-sm text-red-500">{t('saveFailed')}</p>}
      <div className="mt-4 flex justify-between gap-2">
        <Button variant="secondary" onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" />
          {t('addTo.newOne')}
        </Button>
        <Button variant="ghost" onClick={onClose}>{t('form.cancel')}</Button>
      </div>
    </Modal>
  );
}
