import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FolderKanban, Plus } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { listProjects, PROJECTS_QUERY_KEY } from '../../lib/api/projects';
import { isDiscTarget } from '../../lib/solarObject';
import { buttonClass } from '../ui/buttonClass';
import { Tip } from '../ui/Tip';
import { AddToProjectModal } from './AddToProjectModal';
import { NewProjectModal } from './NewProjectModal';

/** The projects an object is in, or one night of it, with a plus to add to them. With none it is a single line, and a viewer, who cannot add, sees nothing. */
export function ObjectProjects({ objectId, objectName, date, isAdmin, className = '' }: {
  objectId: string;
  objectName: string;
  /** Only the projects holding this night, and the plus adds this night. */
  date?: string;
  isAdmin: boolean;
  className?: string;
}) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const disc = isDiscTarget(objectId);
  const projects = useQuery({
    queryKey: [...PROJECTS_QUERY_KEY, 'object', objectId],
    queryFn: () => listProjects(objectId),
    enabled: !disc,
  });
  if (disc || !projects.data) return null;
  const shown = projects.data.filter(p => !date || p.nights.includes(date));
  if (shown.length === 0 && !isAdmin) return null;
  const addLabel = date ? t('loose.add') : t('object.start');

  return (
    <section
      aria-label={t('object.heading')}
      className={`rounded-2xl border p-3.5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'} ${className}`}
    >
      <div className="flex min-h-8 items-center justify-between gap-2">
      <h3 className={`flex items-center gap-2 text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
        <FolderKanban className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        {t('object.heading')}
      </h3>
      {isAdmin && (
        <Tip text={addLabel} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={() => setAdding(true)}
            aria-label={addLabel}
            className={`${buttonClass('secondary', 'sm', isDark)} w-8 px-0! pointer-coarse:h-10 pointer-coarse:w-10`}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </Tip>
      )}
      </div>
      {shown.length > 0 && <ul className="mt-2 flex flex-wrap gap-2">
        {shown.map(p => (
          <li key={p.id} className="min-w-0 max-w-full">
            <Link
              to={`/projects/${p.id}`}
              className={`flex min-h-9 items-center rounded-xl px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <span className="truncate">{p.name}</span>
            </Link>
          </li>
        ))}
      </ul>}
      {adding && (date
        ? <AddToProjectModal objectId={objectId} objectName={objectName} dates={[date]} onClose={() => setAdding(false)} />
        : <NewProjectModal object={{ id: objectId, name: objectName }} onClose={() => setAdding(false)} onCreated={p => navigate(`/projects/${p.id}`)} />
      )}
    </section>
  );
}
