import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { listProjects, PROJECTS_QUERY_KEY } from '../../../lib/api/projects';
import { formatDuration } from '../../../lib/captureMetrics';
import { reviewStateOf, useFrameNights } from '../../../lib/frameReview/useFrameNights';
import { projectCardRows, type ProjectCardRow } from '../../../lib/projectCardRows';
import { NewProjectModal } from '../../projects/NewProjectModal';
import { Button } from '../../ui/Button';
import { ShowAllButton, SideCard } from './SideCard';

const MAX_ROWS = 3;

/** The object's projects, one line each, with the ones that need you on top. A viewer of an object with none sees nothing. */
export function ProjectsCard({ objectId, objectName, isAdmin }: { objectId: string; objectName: string; isAdmin: boolean }) {
  const { t } = useTranslation(['library', 'projects']);
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const { data: projects } = useQuery({
    queryKey: [...PROJECTS_QUERY_KEY, 'object', objectId],
    queryFn: () => listProjects(objectId),
  });

  // One request for every open project's nights, counting this object's own frames as a project does.
  const dates = useMemo(
    () => [...new Set((projects ?? []).filter(p => p.status !== 'finished' && p.subFrames > 0).flatMap(p => p.nights))].sort((a, b) => b.localeCompare(a)),
    [projects],
  );
  const review = useFrameNights(objectId, dates, isAdmin, false);
  if (!projects || (projects.length === 0 && !isAdmin)) return null;

  const rows = projectCardRows(
    projects,
    p => (isAdmin && p.subFrames > 0 && review.isPending
      ? null
      : reviewStateOf(review.data?.nights?.filter(n => p.nights.includes(n.date)), p.nights.length).toDecide),
    isAdmin,
  );
  const state = ({ project, toReview, checking }: ProjectCardRow) => {
    if (checking) return null;
    if (toReview > 0) return t('objectDetail.cards.toReview', { count: toReview });
    const word = t(`projects:status.${project.status}`);
    return project.status === 'collecting' && project.goal && project.goal.leftSec > 0
      ? `${word} · ${t('projects:goalLeft', { time: formatDuration(project.goal.leftSec) })}`
      : word;
  };
  const shown = all ? rows : rows.slice(0, MAX_ROWS);
  const first = rows.find(r => r.actionable);

  return (
    <SideCard
      title={t('projects:object.heading')}
      figure={rows.length > 0 ? rows.length : undefined}
      summary={rows.length > 0 && <>{rows.length}{first && <> · <span className={isDark ? 'text-accent-400' : 'text-accent-700'}>{state(first)}</span></>}</>}
      action={isAdmin && <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>{t('projects:newProject')}</Button>}
    >
      {rows.length === 0 && <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('objectDetail.cards.noProjects')}</p>}
      {rows.length > 0 && (
        <ul className="-mx-2 mt-1">
          {shown.map(row => (
            <li key={row.project.id}>
              <Link
                to={`/projects/${row.project.id}`}
                className={`flex min-h-9 items-center gap-2 rounded-lg px-2 text-sm pointer-coarse:min-h-11 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
              >
                <span className={`min-w-0 flex-1 truncate font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{row.project.name}</span>
                <span className={`shrink-0 text-xs tabular-nums ${
                  row.actionable ? (isDark ? 'text-accent-400' : 'text-accent-700') : isDark ? 'text-slate-400' : 'text-slate-500'
                }`}>{state(row)}</span>
                <ChevronRight className={`h-4 w-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {rows.length > MAX_ROWS && (
        <ShowAllButton
          label={all ? t('objectDetail.cards.showFewer') : t('objectDetail.cards.showAllProjects', { count: rows.length })}
          expanded={all}
          onClick={() => setAll(a => !a)}
        />
      )}
      {adding && <NewProjectModal object={{ id: objectId, name: objectName }} onClose={() => setAdding(false)} onCreated={p => navigate(`/projects/${p.id}`)} />}
    </SideCard>
  );
}
