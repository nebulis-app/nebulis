import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Archive, CalendarPlus, Check, ChevronLeft, Download, Loader2, Package, Pencil, RotateCcw, SquareStack, Telescope, Trash2, Wand2 } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import { useArchiveJob } from '../hooks/useArchiveJob';
import { pageTabClass } from '../components/ui/pageTabClass';
import { Button } from '../components/ui/Button';
import { Modal } from '../components/ui/Modal';
import { ConfirmModal } from '../components/ConfirmModal';
import { reviewStateOf, useFrameNights } from '../lib/frameReview/useFrameNights';
import { FrameMoreMenu, type FrameMoreItem } from '../components/frameReview/FrameMoreMenu';
import { StackModal } from '../components/stacking/StackModal';
import { StackProgress } from '../components/stacking/StackProgress';
import { StackingExportModal } from '../components/StackingExportModal';
import { ObjectIntegrationSection } from '../components/objectDetail/ObjectIntegrationSection';
import { StatusChip } from '../components/projects/StatusChip';
import { ProjectNightsTab } from '../components/projects/ProjectNightsTab';
import { ProjectPicturesTab } from '../components/projects/ProjectPicturesTab';
import { ProjectNotesTab } from '../components/projects/ProjectNotesTab';
import {
  deleteProject, getProject, PROJECTS_QUERY_KEY, setProjectNights, updateProject, type ProjectDetail as Project, type ProjectPatch,
} from '../lib/api/projects';
import { newestToProcess } from '../lib/projectPictures';
import { buttonClass } from '../components/ui/buttonClass';
import { startSubframesArchive } from '../lib/api/library';
import { getCatalogEntry } from '../lib/api/catalog';
import { getActiveSite } from '../lib/api/sites';
import { formatDuration } from '../lib/captureMetrics';
import { filterRecommendations } from '../lib/filterRecommendations';
import { parseDecDegrees, parseRaHours } from '../lib/observationDisplay';
import { formatHm } from '../lib/timeFormat';
import { useSyncSubframes } from '../contexts/SyncSubframesContext';
import { usePlanObject, type PlanResult } from '../components/explore/usePlanObject';
import { CometPanel } from '../components/objectDetail/CometPanel';
import { ProjectPicture } from '../components/projects/ProjectPicture';
import { AboutCard, FilterAdviceCard, NextStepCard, NightsAtThisPace } from '../components/projects/ProjectSidebar';

type Tab = 'nights' | 'pictures' | 'notes';

/** One project: its nights and what has been made from them, with the object's sky, goals and facts beside them. */
export function ProjectDetail() {
  const { id = '' } = useParams<{ id: string }>();
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const project = useQuery({ queryKey: [...PROJECTS_QUERY_KEY, 'one', id], queryFn: () => getProject(id), retry: false });

  if (project.isLoading) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />;
  if (!project.data) {
    return (
      <div className="space-y-3">
        <p role="alert" className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{t('notFound')}</p>
        <Link to="/projects" className="text-sm font-medium text-accent-500 hover:underline">{t('detail.back')}</Link>
      </div>
    );
  }
  return <ProjectView key={project.data.id} project={project.data} />;
}

function ProjectView({ project }: { project: Project }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('nights');
  const [stackNights, setStackNights] = useState<string[] | null>(null);
  const [exportNights, setExportNights] = useState<string[] | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const zip = useArchiveJob();
  const { openObjectSync } = useSyncSubframes();

  const catalog = useQuery({
    queryKey: ['catalog', project.objectId],
    queryFn: () => getCatalogEntry(project.objectId),
    retry: false,
    staleTime: 5 * 60 * 1000,
  });
  const site = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 60_000 });
  const entry = catalog.data;
  const raHours = parseRaHours(entry?.ra);
  const decDegrees = parseDecDegrees(entry?.dec);
  const comet = entry?.type === 'Comet';
  const magnitude = typeof entry?.magnitude === 'number' ? entry.magnitude : null;
  const filterAdvice = entry?.type?.trim() ? filterRecommendations(entry.type) : null;

  const planObject = usePlanObject(site.data?.id ?? null);
  const plan = useMutation<PlanResult>({
    mutationFn: () => planObject({
      objectId: project.objectId,
      name: project.objectName,
      ra: raHours!,
      dec: decDegrees!,
      goalRemainingSec: project.goal?.leftSec,
    }),
  });
  const planMessage = () => {
    const result = plan.data;
    if (!result) return null;
    if (result.ok) return t('detail.planned', { start: formatHm(result.start, result.timeZone), end: formatHm(result.end, result.timeZone) });
    return t(`detail.plan_${result.reason}`);
  };

  const refresh = () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
  const store = (next: Project) => {
    queryClient.setQueryData([...PROJECTS_QUERY_KEY, 'one', project.id], next);
    void refresh();
  };
  const update = useMutation({ mutationFn: (patch: ProjectPatch) => updateProject(project.id, patch), onSuccess: store });
  const nights = useMutation({
    mutationFn: (v: { dates: string[]; included: boolean }) => setProjectNights(project.id, v.dates, v.included),
    onSuccess: store,
  });
  const remove = useMutation({
    mutationFn: () => deleteProject(project.id),
    onSuccess: () => {
      void refresh();
      navigate('/projects', { replace: true });
    },
    onSettled: () => setDeleting(false),
  });

  const withSubs = project.objectNights.filter(n => n.included && n.subFrames > 0).map(n => n.date);
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const toProcess = isAdmin ? newestToProcess(project.pictures) : undefined;

  // The same request the Nights tab makes (same key), so the next step knows whether frames are left to decide without asking twice.
  const reviewDates = [...withSubs].sort((a, b) => b.localeCompare(a));
  const reviewNights = useFrameNights(project.objectId, reviewDates, reviewDates.length > 0, false);
  const toDecide = reviewNights.isError ? 0 : reviewStateOf(reviewNights.data?.nights, reviewDates.length).toDecide;
  // Every night is stacked and a stack is waiting: processing it is the next step, so it takes the amber and Stack steps back.
  const processNext = !!toProcess && project.unstackedNights === 0 && toDecide === 0;

  const download = (keptOnly: boolean) =>
    void zip.start(() => startSubframesArchive(project.objectId, withSubs, undefined, false, undefined, keptOnly));
  const exportItems: FrameMoreItem[] = [
    { id: 'stacking', label: t('detail.exportStacking'), icon: Package, onSelect: () => setExportNights(withSubs) },
    { id: 'all', label: t('detail.downloadAll'), icon: Download, disabled: zip.phase === 'running', onSelect: () => download(false) },
    { id: 'kept', label: t('detail.downloadKept'), icon: Archive, disabled: zip.phase === 'running', onSelect: () => download(true) },
  ];
  const moreItems: FrameMoreItem[] = [
    { id: 'rename', label: t('detail.rename'), icon: Pencil, onSelect: () => setRenaming(project.name) },
    project.status === 'finished'
      ? { id: 'reopen', label: t('detail.reopen'), icon: RotateCcw, onSelect: () => update.mutate({ finished: false }) }
      : { id: 'finish', label: t('detail.finish'), icon: Check, onSelect: () => update.mutate({ finished: true }) },
    { id: 'delete', label: t('detail.delete'), icon: Trash2, danger: true, onSelect: () => setDeleting(true) },
  ];
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'nights', label: t('detail.tabNights'), count: project.nights.length },
    { id: 'pictures', label: t('detail.tabPictures'), count: project.pictures.length },
    { id: 'notes', label: t('detail.tabNotes') },
  ];
  const leavesNightsOut = project.objectNights.some(n => !n.included);
  // Nights are here but their frames are not: fetching them is the thing to do next.
  const needsFrames = isAdmin && project.nights.length > 0 && withSubs.length === 0;
  const canPlan = isAdmin && !comet && project.status !== 'finished' && raHours !== null && decDegrees !== null;
  const about = [
    project.name !== project.objectName ? project.objectName : null,
    project.objectId !== project.objectName ? project.objectId : null,
    entry?.type,
    entry?.constellation !== 'Unknown' ? entry?.constellation : null,
  ].filter(Boolean).join(' · ') || project.objectName;

  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <Link to="/projects" className={`inline-flex items-center gap-1.5 text-xs font-medium hover:text-accent-500 ${quiet}`}>
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          {t('detail.back')}
        </Link>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
          <ProjectPicture
            objectId={project.objectId}
            pictureUrl={project.pictureUrl}
            className={`h-40 w-full shrink-0 rounded-2xl sm:h-20 sm:w-28 ${isDark ? 'bg-slate-900' : 'bg-slate-100'}`}
          />
          <div className="min-w-0 flex-1 space-y-1">
            <h1 className={`font-display text-2xl font-bold tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{project.name}</h1>
            <p className={`text-sm ${quiet}`}>
              <Link to={`/object/${encodeURIComponent(project.objectId)}`} className="hover:underline">{about}</Link>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <StatusChip status={project.status} toReview={toDecide > 0} />
              <span className={`text-sm tabular-nums ${quiet}`}>
                {formatDuration(project.exposureSec)}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {zip.phase === 'running' && (
              <span role="status" className={`text-xs tabular-nums ${quiet}`}>
                {t('detail.zipping', { done: zip.status?.filesDone ?? 0, total: zip.status?.filesTotal ?? 0 })}
              </span>
            )}
            {zip.phase === 'error' && <span role="alert" className="text-xs text-red-500">{t('detail.zipFailed')}</span>}
            {withSubs.length > 0 && <FrameMoreMenu items={exportItems} label={t('detail.export')} text={t('detail.export')} filled />}
            {isAdmin && withSubs.length > 0 && (
              <Button variant={processNext ? 'secondary' : 'primary'} onClick={() => setStackNights(withSubs)}>
                <SquareStack className="h-4 w-4" />
                {t('stack')}
              </Button>
            )}
            {toProcess && (
              <Link to={`/edit/${encodeURIComponent(toProcess.id)}`} state={{ back: `/projects/${project.id}` }} className={buttonClass(processNext ? 'primary' : 'secondary', 'md', isDark)}>
                <Wand2 className="h-4 w-4" />
                {t('detail.process')}
              </Link>
            )}
            {needsFrames && (
              <Button onClick={() => openObjectSync(project.objectId)}>
                <Telescope className="h-4 w-4" />
                {t('detail.getSubs')}
              </Button>
            )}
            {canPlan && (
              <Button variant="secondary" disabled={plan.isPending} onClick={() => plan.mutate()}>
                {plan.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarPlus className="h-4 w-4" />}
                {t('detail.plan')}
              </Button>
            )}
            {isAdmin && <FrameMoreMenu items={moreItems} label={t('detail.more')} filled />}
          </div>
        </div>
        {plan.data && (
          <p role="status" className={`text-sm ${plan.data.ok ? quiet : 'text-red-500'}`}>
            {planMessage()}
            {plan.data.ok && <> <Link to="/planner" className="font-medium text-accent-500 hover:underline">{t('detail.openPlanner')}</Link></>}
          </p>
        )}
      </header>

      {(update.isError || nights.isError || remove.isError) && <p role="alert" className="text-sm text-red-500">{t('saveFailed')}</p>}

      <StackProgress objectId={project.objectId} objectName={project.objectName} onStackAgain={run => setStackNights(run.nights)} />

      {/* One column on a phone: the next step and the goals, then the project, then the year and the facts. */}
      <div className="grid gap-x-5 gap-y-4 lg:grid-cols-[minmax(0,1fr)_24rem] lg:grid-rows-[auto_auto_1fr] lg:items-start">
        <div className="min-w-0 space-y-3 lg:col-start-2 lg:row-start-2" data-testid="project-tonight">
          {comet && <CometPanel libraryObjectId={project.objectId} timeZone={site.data?.timezone || undefined} />}
          <ObjectIntegrationSection
            objectId={project.objectId}
            isAdmin={isAdmin}
            compact
            startFolded
            lead={(
              <NextStepCard
                project={project}
                // The goals are the object's and count all its nights, which is worth saying once nights are left out.
                note={leavesNightsOut ? t('detail.goalsOf', { object: project.objectName }) : undefined}
                actions={{
                  isAdmin,
                  nightsWithFrames: withSubs.length,
                  toDecide,
                  processNext,
                  canPlan,
                  planning: plan.isPending,
                  onStack: () => setStackNights(withSubs),
                  onGetFrames: () => openObjectSync(project.objectId),
                  onPlan: () => plan.mutate(),
                  onFinish: () => update.mutate({ finished: true }),
                  onReopen: () => update.mutate({ finished: false }),
                }}
              />
            )}
            suggestionTarget={entry?.type?.trim() ? {
              objectType: entry.type,
              magnitude,
              majorAxisArcmin: entry.majorAxisArcmin ?? null,
              bortleClass: site.data?.bortleClass ?? null,
            } : null}
          />
          <NightsAtThisPace objectId={project.objectId} />
          {/* Advice for choosing what to shoot: of no use once the data is in. */}
          {filterAdvice && ['planning', 'collecting', 'needsSubs'].includes(project.status) && <FilterAdviceCard recommendations={filterAdvice} />}
        </div>

        <div role="tablist" aria-label={t('detail.tabsLabel')} className={`flex min-w-0 gap-1 overflow-x-auto border-b lg:col-span-2 lg:row-start-1 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          {tabs.map(x => (
            <button key={x.id} role="tab" type="button" aria-selected={tab === x.id} className={pageTabClass(tab === x.id, isDark)} onClick={() => setTab(x.id)}>
              {x.label}
              {x.count !== undefined && <span className="text-xs tabular-nums opacity-70">{x.count}</span>}
            </button>
          ))}
        </div>
        <div className="min-w-0 lg:col-start-1 lg:row-start-2 lg:row-span-2">
          <div role="tabpanel">
            {tab === 'nights' && (
              <ProjectNightsTab
                project={project}
                isAdmin={isAdmin}
                pending={nights.isPending || update.isPending}
                onSetNights={(dates, included) => nights.mutate({ dates, included })}
                onIncludeNewNights={on => update.mutate({ includeNewNights: on })}
                onFramesChanged={() => void refresh()}
                onStack={setStackNights}
                onExport={setExportNights}
              />
            )}
            {tab === 'pictures' && (
              <ProjectPicturesTab project={project} isAdmin={isAdmin} pending={update.isPending} onSetFinal={finalImageId => update.mutate({ finalImageId })} />
            )}
            {tab === 'notes' && (
              <ProjectNotesTab project={project} isAdmin={isAdmin} pending={update.isPending} onSave={notes => update.mutate({ notes })} />
            )}
          </div>
        </div>

        <div className="min-w-0 space-y-3 lg:col-start-2 lg:row-start-3">
          {entry && (
            <AboutCard
              catalogId={entry.id || project.objectId}
              objectName={project.objectName}
              magnitude={magnitude}
              distanceLy={entry.distanceLy ?? null}
              size={entry.size || [entry.majorAxisArcmin, entry.minorAxisArcmin].flatMap(a => (a ? [`${Math.round(a)}′`] : [])).join(' × ') || null}
            />
          )}
        </div>
      </div>

      {stackNights && (
        <StackModal
          objectId={project.objectId}
          objectName={project.objectName}
          initialNights={stackNights}
          onClose={() => { setStackNights(null); void refresh(); }}
        />
      )}
      {exportNights && (
        <StackingExportModal objectId={project.objectId} initialNights={exportNights} onClose={() => setExportNights(null)} />
      )}
      {renaming !== null && (
        <Modal
          isOpen
          onClose={() => setRenaming(null)}
          title={t('detail.renameTitle')}
          className={`mx-4 w-full max-w-sm rounded-3xl border p-6 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
        >
          <form
            className="space-y-4"
            onSubmit={e => {
              e.preventDefault();
              if (!renaming.trim()) return;
              update.mutate({ name: renaming.trim() });
              setRenaming(null);
            }}
          >
            <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('detail.renameTitle')}</h2>
            <input
              aria-label={t('form.name')}
              maxLength={120}
              value={renaming}
              onChange={e => setRenaming(e.target.value)}
              className={`w-full rounded-xl border px-3 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                isDark ? 'border-slate-700 bg-slate-800 text-slate-100' : 'border-slate-200 bg-white text-slate-800'
              }`}
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setRenaming(null)}>{t('form.cancel')}</Button>
              <Button type="submit" disabled={!renaming.trim()}>{t('detail.save')}</Button>
            </div>
          </form>
        </Modal>
      )}
      {deleting && (
        <ConfirmModal
          title={t('detail.delete')}
          message={t('detail.deleteMessage', { name: project.name })}
          confirmLabel={t('detail.delete')}
          pending={remove.isPending}
          onConfirm={() => remove.mutate()}
          onCancel={() => setDeleting(false)}
        />
      )}
    </div>
  );
}
