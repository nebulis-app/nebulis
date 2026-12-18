import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FolderKanban, Plus } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { listProjects, PROJECTS_QUERY_KEY } from '../../lib/api/projects';
import { isDiscTarget } from '../../lib/solarObject';
import { Button } from '../ui/Button';
import { AddToProjectModal } from './AddToProjectModal';
import { NewProjectModal } from './NewProjectModal';

/** The object's projects on its page, or one night's on the night page, with the way to add to them. */
export function ObjectProjects({ objectId, objectName, date, isAdmin, className = '' }: {
  objectId: string;
  objectName: string;
  /** Only the projects holding this night, and "Add to project" for it. */
  date?: string;
  isAdmin: boolean;
  className?: string;
}) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const disc = isDiscTarget(objectId);
  const projects = useQuery({
    queryKey: [...PROJECTS_QUERY_KEY, 'object', objectId],
    queryFn: () => listProjects(objectId),
    enabled: !disc,
  });

  if (disc || !projects.data) return null;
  const shown = date ? projects.data.filter(p => p.nights.includes(date)) : projects.data;
  if (shown.length === 0 && !isAdmin) return null;

  return (
    <section aria-label={t('object.heading')} className={`flex flex-wrap items-center gap-2 ${className}`}>
      <FolderKanban className={`h-4 w-4 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} aria-hidden="true" />
      <span className="text-sm font-medium">{t('object.heading')}</span>
      {shown.map(p => (
        <Link
          key={p.id}
          to={`/projects/${p.id}`}
          className={`rounded-xl px-3 py-1 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
            isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
          }`}
        >
          {p.name}
        </Link>
      ))}
      {isAdmin && (
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" />
          {date ? t('loose.add') : shown.length > 0 ? t('newProject') : t('object.start')}
        </Button>
      )}
      {open && (date
        ? <AddToProjectModal objectId={objectId} objectName={objectName} dates={[date]} onClose={() => setOpen(false)} />
        : <NewProjectModal object={{ id: objectId, name: objectName }} onClose={() => setOpen(false)} onCreated={p => navigate(`/projects/${p.id}`)} />
      )}
    </section>
  );
}
