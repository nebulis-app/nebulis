import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Plus } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { PageTitleRow } from '../components/ui/PageTitleRow';
import { QueryFailure } from '../components/ui/QueryFailure';
import { heldFailure } from '../lib/failedQuery';
import { pageTabClass } from '../components/ui/pageTabClass';
import { Button } from '../components/ui/Button';
import { StackModal } from '../components/stacking/StackModal';
import { StatusChip } from '../components/projects/StatusChip';
import { ProjectPicture } from '../components/projects/ProjectPicture';
import { GoalBar } from '../components/projects/GoalBar';
import { NewProjectModal } from '../components/projects/NewProjectModal';
import { AddToProjectModal } from '../components/projects/AddToProjectModal';
import { LooseObjectList } from '../components/projects/LooseObjectList';
import { listLooseObjects, listProjects, PROJECTS_QUERY_KEY, type LooseObject, type ProjectSummary } from '../lib/api/projects';
import { formatDuration } from '../lib/captureMetrics';
import { formatNumber } from '../lib/formatLocale';

/** All of them at once (the route's limit), so the list can be sorted here. */
const LOOSE_LIMIT = 500;

type Dialog =
  | { kind: 'new'; object?: { id: string; name: string } }
  | { kind: 'add'; row: LooseObject }
  | { kind: 'stack'; project: ProjectSummary }
  | null;

/** The pictures being made, and the data not yet in one. */
export function ProjectsPage() {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<Dialog>(null);

  const projects = useQuery({ queryKey: [...PROJECTS_QUERY_KEY, 'list'], queryFn: () => listProjects() });
  const unassigned = useQuery({
    queryKey: [...PROJECTS_QUERY_KEY, 'loose'],
    queryFn: () => listLooseObjects(LOOSE_LIMIT),
  });

  const list = projects.data ?? [];
  const open = list.filter(p => p.status !== 'finished');
  const finished = list.filter(p => p.status === 'finished');
  // The Finished tab only exists while something is finished; reopening the last one drops back to Projects.
  const requested = params.get('tab');
  const view: 'projects' | 'loose' | 'finished' = requested === 'loose' ? 'loose' : requested === 'finished' && finished.length > 0 ? 'finished' : 'projects';
  const loose = view === 'loose';
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const surface = `rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
  const tabs = [
    { id: 'projects' as const, label: t('tabProjects'), count: projects.data ? open.length : undefined },
    ...(finished.length > 0 ? [{ id: 'finished' as const, label: t('tabFinished'), count: finished.length }] : []),
    { id: 'loose' as const, label: t('tabLoose'), count: unassigned.data?.total },
  ];

  const card = (p: ProjectSummary) => (
    <li key={p.id} className={`flex flex-col overflow-hidden ${surface}`}>
      <Link to={`/projects/${p.id}`} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500" tabIndex={-1} aria-hidden="true">
        <ProjectPicture objectId={p.objectId} pictureUrl={p.pictureUrl} className={`aspect-video ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`} />
      </Link>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <div className="min-w-0">
          <Link to={`/projects/${p.id}`} className="font-display text-lg font-semibold hover:underline">{p.name}</Link>
          {p.name !== p.objectName && <p className={`text-sm ${quiet}`}>{p.objectName}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip status={p.status} />
          <span className={`text-xs tabular-nums ${quiet}`}>
            {t('nights', { count: p.nights.length })} · {formatDuration(p.exposureSec)}
          </span>
        </div>
        <GoalBar goal={p.goal} />
        <div className="mt-auto flex items-center justify-between gap-2">
          <span className={`text-xs ${quiet}`}>
            {p.unstackedNights > 0 ? t('unstacked', { count: p.unstackedNights }) : p.status === 'stacked' ? t('nothingNew') : ''}
          </span>
          {isAdmin && p.unstackedNights > 0 && p.status !== 'finished'
            ? <Button size="sm" variant="quiet" onClick={() => setDialog({ kind: 'stack', project: p })}>{t('stack')}</Button>
            : <Button size="sm" variant="secondary" onClick={() => navigate(`/projects/${p.id}`)}>{t('open')}</Button>}
        </div>
      </div>
    </li>
  );

  const active = loose ? unassigned : projects;

  return (
    <div className="space-y-6">
      <PageTitleRow
        title={t('title')}
        isDark={isDark}
        showStats={list.length > 0}
        stats={[{ value: formatNumber(list.length), label: t('count', { count: list.length }) }]}
        actions={isAdmin && (
          <Button onClick={() => setDialog({ kind: 'new' })}>
            <Plus className="h-4 w-4" />
            {t('newProject')}
          </Button>
        )}
      />

      <div role="tablist" aria-label={t('tabsLabel')} className={`flex gap-1 overflow-x-auto border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        {tabs.map(tab => {
          const selected = tab.id === view;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={selected}
              className={pageTabClass(selected, isDark)}
              onClick={() => setParams(tab.id === 'projects' ? {} : { tab: tab.id }, { replace: true })}
            >
              {tab.label}
              {tab.count !== undefined && <span className={`text-xs tabular-nums ${selected ? '' : quiet}`}>{formatNumber(tab.count)}</span>}
            </button>
          );
        })}
      </div>

      <QueryFailure queries={[heldFailure(active)]} />
      {active.isLoading && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}

      {!loose && projects.data && (
        <>
          {list.length === 0 && <p className={`text-sm ${quiet}`}>{t('empty')}</p>}
          {(view === 'finished' ? finished : open).length > 0 && (
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{(view === 'finished' ? finished : open).map(card)}</ul>
          )}
        </>
      )}

      {loose && unassigned.data && (
        unassigned.data.objects.length === 0 ? <p className={`text-sm ${quiet}`}>{t('loose.empty')}</p> : (
          <LooseObjectList
            rows={unassigned.data.objects}
            isAdmin={isAdmin}
            onStart={row => setDialog({ kind: 'new', object: { id: row.objectId, name: row.objectName } })}
            onAdd={row => setDialog({ kind: 'add', row })}
          />
        )
      )}

      {dialog?.kind === 'new' && (
        <NewProjectModal object={dialog.object} onClose={() => setDialog(null)} onCreated={p => navigate(`/projects/${p.id}`)} />
      )}
      {dialog?.kind === 'add' && (
        <AddToProjectModal objectId={dialog.row.objectId} objectName={dialog.row.objectName} dates={dialog.row.nights} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'stack' && (
        <StackModal
          objectId={dialog.project.objectId}
          objectName={dialog.project.objectName}
          initialNights={dialog.project.nights}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
