import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Plus, Settings } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useBuiltInTools } from '../hooks/useBuiltInTools';
import { StackingExportModal } from '../components/StackingExportModal';
import { buttonClass } from '../components/ui/buttonClass';
import { Tip } from '../components/ui/Tip';
import { useAuth } from '../contexts/AuthContext';
import { TAB_HEADER_RIGHT, TabbedPageHeader } from '../components/ui/TabbedPageHeader';
import { QueryFailure } from '../components/ui/QueryFailure';
import { heldFailure } from '../lib/failedQuery';
import { pageTabClass } from '../components/ui/pageTabClass';
import { SortMenu } from '../components/filters/SortMenu';
import { ViewMenu, type ListLayout } from '../components/filters/ViewMenu';
import { Button } from '../components/ui/Button';
import { StackModal } from '../components/stacking/StackModal';
import { StatusChip } from '../components/projects/StatusChip';
import { StageChip } from '../components/projects/ProjectStage';
import { useProjectStages } from '../hooks/useProjectStages';
import { useProjectsToReview } from '../hooks/useProjectsToReview';
import { ProjectPicture } from '../components/projects/ProjectPicture';
import { GoalBar } from '../components/projects/GoalBar';
import { NewProjectModal } from '../components/projects/NewProjectModal';
import { AddToProjectModal } from '../components/projects/AddToProjectModal';
import { LooseObjectList } from '../components/projects/LooseObjectList';
import { ProjectBoard } from '../components/projects/ProjectBoard';
import { LOOSE_SORTS, type LooseSort } from '../components/projects/looseSorts';
import { ProjectRow, ProjectTable } from '../components/projects/ProjectRows';
import { objectAbout } from '../components/projects/objectAbout';
import { getLibraryObjects } from '../lib/api/library';
import { listLooseObjects, listProjects, PROJECTS_QUERY_KEY, type LooseObject, type ProjectSummary } from '../lib/api/projects';
import { formatDuration } from '../lib/captureMetrics';
import { formatNumber } from '../lib/formatLocale';
import { setUiSetting } from '../lib/uiSettings';
import { TabCount } from '../components/ui/TabCount';

/** All of them at once (the route's limit), so the list can be sorted here. */
const LOOSE_LIMIT = 500;
const LAYOUT_STORAGE_KEY = 'nebulis-projects-layout';
const SORT_STORAGE_KEY = 'nebulis-projects-sort';
const LOOSE_SORT_STORAGE_KEY = 'nebulis-projects-loose-sort';

const PROJECT_SORTS = [
  { value: 'latest', labelKey: 'loose.sortLatest' },
  { value: 'time', labelKey: 'loose.sortTime' },
  { value: 'name', labelKey: 'loose.sortName' },
  { value: 'ready', labelKey: 'status.ready' },
] as const;
type ProjectSort = typeof PROJECT_SORTS[number]['value'];

function readSort<T extends string>(key: string, sorts: ReadonlyArray<{ value: T }>, fallback: T): T {
  try { return sorts.find(s => s.value === localStorage.getItem(key))?.value ?? fallback; } catch { return fallback; }
}

/** Nights a Stack button would act on. A finished project is left alone. */
const toStack = (p: ProjectSummary) => p.status === 'finished' ? 0 : p.unstackedNights;

function readLayout(): ListLayout {
  try { return localStorage.getItem(LAYOUT_STORAGE_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
}

type Dialog =
  | { kind: 'new'; object?: { id: string; name: string } }
  | { kind: 'add'; row: LooseObject }
  | { kind: 'stack'; project: ProjectSummary }
  | { kind: 'export'; project: ProjectSummary }
  | null;

/** The pictures being made, and the data not yet in one. */
export function ProjectsPage() {
  const { t, i18n } = useTranslation('projects');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const { stacking } = useBuiltInTools();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [layout, setLayout] = useState<ListLayout>(readLayout);
  const changeLayout = (next: ListLayout) => {
    setLayout(next);
    setUiSetting(LAYOUT_STORAGE_KEY, next);
  };
  const [sort, setSort] = useState<ProjectSort>(() => readSort(SORT_STORAGE_KEY, PROJECT_SORTS, 'latest'));
  const changeSort = (next: ProjectSort) => {
    setSort(next);
    setUiSetting(SORT_STORAGE_KEY, next);
  };
  const [looseSort, setLooseSort] = useState<LooseSort>(() => readSort(LOOSE_SORT_STORAGE_KEY, LOOSE_SORTS, 'latest'));
  const changeLooseSort = (next: LooseSort) => {
    setLooseSort(next);
    setUiSetting(LOOSE_SORT_STORAGE_KEY, next);
  };

  const projects = useQuery({ queryKey: [...PROJECTS_QUERY_KEY, 'list'], queryFn: () => listProjects() });
  const unassigned = useQuery({
    queryKey: [...PROJECTS_QUERY_KEY, 'loose'],
    queryFn: () => listLooseObjects(LOOSE_LIMIT),
  });

  // The Library's own list, for each object's catalog number and type.
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 60_000 });
  const known = useMemo(() => new Map((objects.data ?? []).map(o => [o.id, o])), [objects.data]);

  const list = projects.data ?? [];
  const stages = useProjectStages();
  const toReview = useProjectsToReview(list);
  const open = list.filter(p => p.status !== 'finished');
  const finished = list.filter(p => p.status === 'finished');
  // The Finished tab only exists while something is finished; reopening the last one drops back to Projects.
  const requested = params.get('tab');
  const view: 'projects' | 'loose' | 'finished' | 'board' = requested === 'loose' ? 'loose' : requested === 'board' ? 'board' : requested === 'finished' && finished.length > 0 ? 'finished' : 'projects';
  const loose = view === 'loose';
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const surface = `rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
  const tabs = [
    { id: 'projects' as const, label: t('tabProjects'), count: projects.data ? open.length : undefined },
    ...(finished.length > 0 ? [{ id: 'finished' as const, label: t('tabFinished'), count: finished.length }] : []),
    { id: 'loose' as const, label: t('tabLoose'), count: unassigned.data?.total },
    { id: 'board' as const, label: t('tabBoard'), count: undefined },
  ];
  const stackButton = (p: ProjectSummary) => isAdmin && toStack(p) > 0 && (
    <Button size="sm" variant="quiet" onClick={() => setDialog({ kind: stacking ? 'stack' : 'export', project: p })}>
      {t(stacking ? 'stack' : 'export')}
    </Button>
  );
  const nightsNote = (p: ProjectSummary) => {
    const nights = t('nights', { count: p.nights.length });
    return p.unstackedNights > 0 ? t(stacking ? 'nightsUnstacked' : 'nightsUnpictured', { nights, count: p.unstackedNights }) : nights;
  };
  const about = (p: ProjectSummary) =>
    [p.name === p.objectName ? '' : p.objectName, objectAbout(known.get(p.objectId), p.name, p.objectName)].filter(Boolean).join(' · ');
  const statusLine = (p: ProjectSummary) => (
    <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${quiet}`}>
      <StatusChip status={p.status} toReview={toReview.has(p.id)} />
      {about(p) && <span>{about(p)}</span>}
    </div>
  );
  const picture = (p: ProjectSummary, className: string) => (
    <ProjectPicture objectId={p.objectId} pictureUrl={p.pictureUrl} className={`${className} ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`} />
  );

  const card = (p: ProjectSummary) => (
    <li key={p.id} className={`relative flex flex-col overflow-hidden ${surface}`}>
      {picture(p, 'aspect-video')}
      <div className="flex flex-1 flex-col gap-2 p-4">
        <Link
          to={`/projects/${p.id}`}
          className="font-display text-lg font-semibold hover:underline after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent-500"
        >
          {p.name}
        </Link>
        {stages?.get(p.id) && <StageChip stage={stages.get(p.id)!.stage} />}
        {statusLine(p)}
        <p className={`text-xs tabular-nums ${quiet}`}>{nightsNote(p)} · {formatDuration(p.exposureSec)}</p>
        {p.goal && <GoalBar goal={p.goal} />}
        {isAdmin && toStack(p) > 0 && <div className="relative z-10 mt-auto self-end">{stackButton(p)}</div>}
      </div>
    </li>
  );

  const board = view === 'board';
  const row = (p: ProjectSummary) => (
    <ProjectRow
      key={p.id}
      name={p.name}
      to={`/projects/${p.id}`}
      picture={picture(p, 'h-16 w-24 rounded-xl')}
      latestNight={p.nights[0]}
      nightsNote={nightsNote(p)}
      totalTime={formatDuration(p.exposureSec)}
      timeNote={p.goal ? <div className="pt-1"><GoalBar goal={p.goal} /></div> : t('framesShot', { count: p.frames })}
      action={stackButton(p)}
    >
      {statusLine(p)}
    </ProjectRow>
  );

  const active = loose ? unassigned : projects;
  const latest = (a: ProjectSummary, b: ProjectSummary) =>
    (b.nights[0] ?? '').localeCompare(a.nights[0] ?? '') || a.name.localeCompare(b.name, i18n.language);
  const by: Record<ProjectSort, (a: ProjectSummary, b: ProjectSummary) => number> = {
    latest,
    time: (a, b) => b.exposureSec - a.exposureSec || latest(a, b),
    name: (a, b) => a.name.localeCompare(b.name, i18n.language, { numeric: true }),
    ready: (a, b) => toStack(b) - toStack(a) || latest(a, b),
  };
  const shown = [...(view === 'finished' ? finished : open)].sort(by[sort]);

  return (
    <div className="space-y-6">
      <TabbedPageHeader
        title={t('title')}
        isDark={isDark}
        tabs={(
          <div role="tablist" aria-label={t('tabsLabel')} className="flex min-w-0 gap-1 overflow-x-auto no-scrollbar">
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
                  {tab.count !== undefined && <TabCount active={selected} isDark={isDark}>{formatNumber(tab.count)}</TabCount>}
                </button>
              );
            })}
          </div>
        )}
      >
        <div className={TAB_HEADER_RIGHT}>
        {isAdmin && (
          <Tip text={t('toolSettings')} describe={false} className="inline-flex">
            <Link to="/settings?tab=library&section=processing" aria-label={t('toolSettings')} className={buttonClass('secondary', 'md', isDark, 'w-10 !px-0')}>
              <Settings className="h-4 w-4" />
            </Link>
          </Tip>
        )}
        {!loose && shown.length > 0 && (
          <ViewMenu
            isDark={isDark}
            layout={layout}
            onLayoutChange={changeLayout}
            sort={sort}
            sortOptions={PROJECT_SORTS.map(o => ({ value: o.value, label: t(o.labelKey) }))}
            onSortChange={changeSort}
            labels={{
              view: t('layout.label'), button: t('view'), layoutHeading: t('layout.heading'),
              sortHeading: t('loose.sort'), grid: t('layout.grid'), list: t('layout.list'),
            }}
          />
        )}
        {loose && !!unassigned.data && unassigned.data.objects.length + unassigned.data.noSubs.length > 0 && (
          <SortMenu
            isDark={isDark}
            value={looseSort}
            options={LOOSE_SORTS.map(o => ({ value: o.value, label: t(o.labelKey) }))}
            onChange={changeLooseSort}
            ariaLabel={t('loose.sort')}
          />
        )}
        {isAdmin && (
          <Button onClick={() => setDialog({ kind: 'new' })}>
            <Plus className="h-4 w-4" />
            {t('newProject')}
          </Button>
        )}
        </div>
      </TabbedPageHeader>

      {!board && <QueryFailure queries={[heldFailure(active)]} />}
      {!board && active.isLoading && <Loader2 className="h-5 w-5 animate-spin text-slate-400" />}

      {board && (
        <ProjectBoard
          isAdmin={isAdmin}
          onStart={row => setDialog({ kind: 'new', object: { id: row.objectId, name: row.objectName } })}
          onAdd={row => setDialog({ kind: 'add', row })}
        />
      )}

      {!loose && !board && projects.data && (
        <>
          {shown.length === 0 && <p className={`text-sm ${quiet}`}>{t(list.length === 0 ? 'empty' : 'allFinished')}</p>}
          {shown.length > 0 && (
            layout === 'list'
              ? <ProjectTable>{shown.map(row)}</ProjectTable>
              : <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{shown.map(card)}</ul>
          )}
        </>
      )}

      {loose && unassigned.data && (
        <>
          {unassigned.data.objects.length === 0 && <p className={`text-sm ${quiet}`}>{t('loose.empty')}</p>}
          <LooseObjectList
            sort={looseSort}
            rows={unassigned.data.objects}
            noSubs={unassigned.data.noSubs}
            noSubsTotal={unassigned.data.noSubsTotal}
            isAdmin={isAdmin}
            onStart={row => setDialog({ kind: 'new', object: { id: row.objectId, name: row.objectName } })}
            onAdd={row => setDialog({ kind: 'add', row })}
          />
        </>
      )}

      {dialog?.kind === 'new' && (
        <NewProjectModal object={dialog.object} onClose={() => setDialog(null)} onCreated={p => navigate(`/projects/${p.id}`)} />
      )}
      {dialog?.kind === 'add' && (
        <AddToProjectModal objectId={dialog.row.objectId} objectName={dialog.row.objectName} dates={dialog.row.nights} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'export' && (
        <StackingExportModal objectId={dialog.project.objectId} initialNights={dialog.project.nights} onClose={() => setDialog(null)} />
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
