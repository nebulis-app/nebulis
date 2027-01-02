import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { listProjects, PROJECTS_QUERY_KEY } from '../../lib/api/projects';
import { SideCard } from '../objectDetail/cards/SideCard';
import { useSunWording } from '../objectMedia/solarObjectContext';
import { AddToProjectModal } from '../projects/AddToProjectModal';
import { Button } from '../ui/Button';

/** The projects that hold this night, and the way to put it in one. A viewer, who cannot add, sees nothing when there are none. */
export function NightProjectsCard({ objectId, objectName, date, isAdmin }: { objectId: string; objectName: string; date: string; isAdmin: boolean }) {
  const { t } = useTranslation(['observations', 'projects']);
  const { isDark } = useTheme();
  const sun = useSunWording();
  const [adding, setAdding] = useState(false);
  const { data } = useQuery({ queryKey: [...PROJECTS_QUERY_KEY, 'object', objectId], queryFn: () => listProjects(objectId) });
  if (!data) return null;
  const projects = data.filter(p => p.nights.includes(date));
  if (projects.length === 0 && !isAdmin) return null;
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <SideCard
      title={t('projects:object.heading')}
      figure={projects.length > 0 ? projects.length : undefined}
      summary={projects.length > 0 ? projects.map(p => p.name).join(', ') : undefined}
      action={isAdmin && <Button variant="secondary" size="sm" type="button" onClick={() => setAdding(true)}>{t('projects:loose.add')}</Button>}
    >
      {projects.length === 0 ? <p className={`text-sm ${quiet}`}>{t('observationDetail.nightPage.noProject', sun)}</p> : (
        <ul className="-mx-2 mt-1">
          {projects.map(p => (
            <li key={p.id}>
              <Link
                to={`/projects/${p.id}`}
                className={`flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm pointer-coarse:min-h-11 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
              >
                <span className={`min-w-0 flex-1 truncate font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{p.name}</span>
                <span className={`shrink-0 text-xs ${quiet}`}>{t('observationDetail.nightPage.includesNight', sun)}</span>
                <ChevronRight className={`h-4 w-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {adding && <AddToProjectModal objectId={objectId} objectName={objectName} dates={[date]} onClose={() => setAdding(false)} />}
    </SideCard>
  );
}
