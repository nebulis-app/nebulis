import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Archive, CalendarPlus, Check, ChevronLeft, Download, ImagePlus, ListChecks, Loader2, Package, Pencil, RotateCcw, SquareStack, Telescope, Trash2, Wand2 } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useBuiltInTools } from '../hooks/useBuiltInTools';
import { UploadProcessedModal } from '../components/UploadProcessedModal';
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
import { StageChip, StagePicker } from '../components/projects/ProjectStage';
import { useProjectStages } from '../hooks/useProjectStages';
import { ProjectNightsTab } from '../components/projects/ProjectNightsTab';
import { ProjectPicturesTab } from '../components/projects/ProjectPicturesTab';
import { ProjectNotesTab } from '../components/projects/ProjectNotesTab';
import {
  deleteProject, getProject, PROJECTS_QUERY_KEY, setProjectNights, updateProject, type ProjectDetail as Project, type ProjectPatch,
} from '../lib/api/projects';
import { newestToProcess } from '../lib/projectPictures';
import { projectNextStep } from '../lib/projectNextStep';
import { GoalBar } from '../components/projects/GoalBar';
import { buttonClass } from '../components/ui/buttonClass';
import { getIntegrationByFilter, startSubframesArchive } from '../lib/api/library';
import { getCatalogEntry } from '../lib/api/catalog';
import { getActiveSite } from '../lib/api/sites';
import { formatDuration } from '../lib/captureMetrics';
import { filterRecommendations } from '../lib/filterRecommendations';
import { formatAngularSize, parseDecDegrees, parseRaHours } from '../lib/observationDisplay';
import { formatHm } from '../lib/timeFormat';
import { useSyncSubframes } from '../contexts/SyncSubframesContext';
import { usePlanObject, type PlanResult } from '../components/explore/usePlanObject';
import { CometPanel } from '../components/objectDetail/CometPanel';
import { ProjectPicture } from '../components/projects/ProjectPicture';
import { AboutCard, FilterAdviceCard, NightsAtThisPace, ProjectSidePanel } from '../components/projects/ProjectSidebar';
import { TabCount } from '../components/ui/TabCount';

type Tab = 'nights' | 'pictures' | 'notes';

/** On a phone the amber button takes its own row and the others share the next one. */
const PRIMARY_WIDTH = 'basis-full sm:basis-auto';
const SECONDARY_WIDTH = 'flex-1 sm:flex-none';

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
  const stages = useProjectStages();
  const [tab, setTab] = useState<Tab>('nights');
  const [stackNights, setStackNights] = useState<string[] | null>(null);
  const [stackCombineGains, setStackCombineGains] = useState(false);
  const openStack = (nights: string[], combineGains = false) => { setStackCombineGains(combineGains); setStackNights(nights); };
  const { stacking, processing } = useBuiltInTools();
  // Non-null while a picture made elsewhere is being added; the nights it starts with.
  const [addNights, setAddNights] = useState<string[] | null>(null);
  const [exportNights, setExportNights] = useState<string[] | null>(null);
  // Which night's frames are open, and which one asked for its viewer. Here so the header's Review can set both.
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [reviewDate, setReviewDate] = useState<string | null>(null);
  // Every night's frames in one list. In the address, so Back returns to the nights and the list can be linked to.
  const [params, setParams] = useSearchParams();
  const setAllFrames = (on: boolean) => setParams(on ? { frames: 'all' } : {}, { replace: !on });
  const [reviewAll, setReviewAll] = useState(false);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null);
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
  const update = useMutation({
    mutationFn: (patch: ProjectPatch) => updateProject(project.id, patch),
    onSuccess: (next, patch) => {
      store(next);
      // Reopening can change its object's processing status.
      if (patch.finished === false) void queryClient.invalidateQueries({ queryKey: ['library-objects'] });
    },
  });
  const nights = useMutation({
    mutationFn: (v: { dates: string[]; included: boolean }) => setProjectNights(project.id, v.dates, v.included),
    onSuccess: store,
  });
  const remove = useMutation({
    mutationFn: () => deleteProject(project.id),
    onSuccess: () => {
      void refresh();
      // Deleting the last one can change its object's processing status.
      void queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      navigate('/projects', { replace: true });
    },
    onSettled: () => setDeleting(false),
  });

  const withSubs = project.objectNights.filter(n => n.included && n.subFrames > 0).map(n => n.date);
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  // Star Trails and the other wide captures are never stacked, so nothing here offers it.
  const stackable = project.stackable !== false;
  const toProcess = isAdmin ? newestToProcess(project.pictures) : undefined;

  // The same request the Nights tab makes (same key), so the next step knows whether frames are left to decide without asking twice.
  const reviewDates = [...withSubs].sort((a, b) => b.localeCompare(a));
  const reviewNights = useFrameNights(project.objectId, reviewDates, reviewDates.length > 0, false);
  const card = stages?.get(project.id);
  const queue = reviewStateOf(reviewNights.data?.nights, reviewDates.length);
  const toDecide = reviewNights.isError ? 0 : queue.toDecide;
  const step = projectNextStep(project, {
    nightsWithFrames: withSubs.length,
    queueSettled: withSubs.length === 0 || reviewNights.isError || queue.settled,
    toDecide,
    // With both tools off there is nothing left to do to a picture here.
    hasStack: !!toProcess && (processing || stacking),
    processing,
  });
  // The nights an added picture most likely used: those still without one, else the newest.
  const unpictured = project.objectNights.filter(n => n.included && n.subFrames > 0 && !n.pictured).map(n => n.date);
  const openAdd = () => setAddNights(unpictured.length > 0 ? unpictured : reviewDates.slice(0, 1));
  // The list takes the page's width: its columns need it, and the cards beside it are not about single frames.
  const allFrames = tab === 'nights' && params.get('frames') === 'all' && withSubs.length > 1;
  const review = (date: string) => {
    // With every night listed, one pass goes through all of them.
    if (allFrames) { setReviewAll(true); return; }
    setTab('nights');
    setOpenDate(date);
    setReviewDate(date);
  };

  // The project counts this object only. A mosaic or filter version of it is counted apart, and named in Integration.
  const allVersions = useQuery({ queryKey: ['integration-by-filter', project.objectId], queryFn: () => getIntegrationByFilter(project.objectId) });
  const ownOnly = useQuery({ queryKey: ['integration-by-filter', project.objectId, 'own'], queryFn: () => getIntegrationByFilter(project.objectId, false) });
  const elsewhereSec = allVersions.data && ownOnly.data ? allVersions.data.totalExposureSec - ownOnly.data.totalExposureSec : 0;

  const download = (keptOnly: boolean) =>
    void zip.start(() => startSubframesArchive(project.objectId, withSubs, undefined, false, undefined, keptOnly));
  const canPlan = isAdmin && !comet && project.status !== 'finished' && raHours !== null && decDegrees !== null;
  const zipping = zip.phase === 'running';
  // The menu holds whatever the header does not show as its amber button.
  const moreItems: FrameMoreItem[] = [
    ...(canPlan && step !== 'collecting' ? [{ id: 'plan', label: t('detail.plan'), icon: CalendarPlus, disabled: plan.isPending, onSelect: () => plan.mutate() }] : []),
    // With stacking off, Export has its own button in the header.
    ...(stackable && withSubs.length > 0 && stacking ? [
      { id: 'stacking', label: t('detail.exportStacking'), icon: Package, onSelect: () => setExportNights(withSubs) },
    ] : []),
    ...(withSubs.length > 0 ? [
      { id: 'all', label: t('detail.downloadAll'), icon: Download, disabled: zipping, onSelect: () => download(false) },
      { id: 'kept', label: t('detail.downloadKept'), icon: Archive, disabled: zipping, onSelect: () => download(true) },
    ] : []),
    ...(isAdmin ? [
      { id: 'rename', label: t('detail.rename'), icon: Pencil, onSelect: () => setRenaming(project.name) },
      ...(step === 'finished' || step === 'goalMet' || step === 'finish' ? [] : [{ id: 'finish', label: t('detail.finish'), icon: Check, onSelect: () => update.mutate({ finished: true }) }]),
      { id: 'delete', label: t('detail.delete'), icon: Trash2, danger: true, onSelect: () => setDeleting(true) },
    ] : []),
  ];
  const processLink = (primary: boolean) => processing && toProcess && (
    <Link to={`/edit/${encodeURIComponent(toProcess.id)}`} state={{ back: `/projects/${project.id}` }} className={buttonClass(primary ? 'primary' : 'secondary', 'md', isDark, primary ? PRIMARY_WIDTH : SECONDARY_WIDTH)}>
      <Wand2 className="h-4 w-4" />
      {t('detail.process')}
    </Link>
  );
  const amber = (label: string, Icon: typeof Check, run: () => void, disabled = false) => (
    <Button className={PRIMARY_WIDTH} disabled={disabled} onClick={run}>
      <Icon className="h-4 w-4" />
      {label}
    </Button>
  );
  const primaryAction = (): ReactNode => {
    if (!isAdmin) return null;
    switch (step) {
      case 'finished': return amber(t('detail.reopen'), RotateCcw, () => update.mutate({ finished: false }));
      case 'needFrames': return amber(t('detail.getSubs'), Telescope, () => openObjectSync(project.objectId));
      case 'review': return amber(t('detail.reviewFrames', { count: toDecide }), ListChecks, () => review(queue.nextNight!));
      case 'stack': return stacking
        ? amber(t('stack'), SquareStack, () => openStack(withSubs))
        : amber(t('detail.exportStacking'), Package, () => setExportNights(withSubs));
      case 'process': return processLink(true);
      case 'download': return toProcess && (
        <a href={toProcess.url} download={toProcess.originalName} className={buttonClass('primary', 'md', isDark, PRIMARY_WIDTH)}>
          <Download className="h-4 w-4" />
          {t('detail.downloadStack')}
        </a>
      );
      case 'collecting': return canPlan ? amber(t('detail.plan'), plan.isPending ? Loader2 : CalendarPlus, () => plan.mutate(), plan.isPending) : null;
      case 'finish':
      case 'goalMet': return amber(t('detail.finish'), Check, () => update.mutate({ finished: true }));
      default: return null;
    }
  };
  // Every night counts here, also one whose sub-frames are not on the server: it can still be missing from the picture.
  const pictured = project.objectNights.filter(n => n.included && n.pictured).length;
  const stepText: Partial<Record<typeof step, string>> = {
    finished: t('detail.next.finished'),
    noNights: t('detail.next.noNights'),
    needFrames: project.goal && project.goal.leftSec > 0
      ? `${t('detail.next.needFrames')} · ${t('goalLeft', { time: formatDuration(project.goal.leftSec) })}`
      : t('detail.next.needFrames'),
    review: t('detail.next.decide', { count: toDecide }),
    stack: t(stacking ? 'unstacked' : 'withoutPicture', { count: project.unstackedNights }),
    process: t(stacking ? 'detail.next.process' : 'detail.next.processPicture'),
    download: t('detail.next.download'),
    collecting: t('detail.next.collecting', { time: formatDuration(project.goal?.leftSec ?? 0) }),
    goalMet: t('goalMet'),
    finish: t('detail.next.finish'),
    nothing: stacking ? t('nothingNew')
      : pictured === project.nights.length ? t('allPictured')
      : t('picturedOf', { done: pictured, total: project.nights.length }),
  };
  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: 'nights', label: t('detail.tabNights'), count: project.nights.length },
    { id: 'pictures', label: t('detail.tabPictures'), count: project.pictures.length },
    { id: 'notes', label: t('detail.tabNotes') },
  ];
  const leavesNightsOut = project.objectNights.some(n => !n.included);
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
              {card
                ? isAdmin ? <StagePicker card={card} /> : <StageChip stage={card.stage} />
                : <StatusChip status={project.status} toReview={toDecide > 0} />}
              {stepText[step] && <span role="status" className={`text-sm tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{stepText[step]}</span>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {zipping && (
              <span role="status" className={`text-xs tabular-nums ${quiet}`}>
                {t('detail.zipping', { done: zip.status?.filesDone ?? 0, total: zip.status?.filesTotal ?? 0 })}
              </span>
            )}
            {zip.phase === 'error' && <span role="alert" className="text-xs text-red-500">{t('detail.zipFailed')}</span>}
            {primaryAction()}
            {isAdmin && stackable && withSubs.length > 0 && step !== 'stack' && (stacking ? (
              <Button variant="secondary" className={SECONDARY_WIDTH} onClick={() => openStack(withSubs)}>
                <SquareStack className="h-4 w-4" />
                {t('stack')}
              </Button>
            ) : (
              <Button variant="secondary" className={SECONDARY_WIDTH} onClick={() => setExportNights(withSubs)}>
                <Package className="h-4 w-4" />
                {t('detail.exportStacking')}
              </Button>
            ))}
            {isAdmin && !stacking && withSubs.length > 0 && !['review', 'checking', 'finished'].includes(step) && (
              <Button variant="secondary" className={SECONDARY_WIDTH} onClick={openAdd}>
                <ImagePlus className="h-4 w-4" />
                {t('detail.addPicture')}
              </Button>
            )}
            {step !== 'process' && processLink(false)}
            <FrameMoreMenu items={moreItems} label={t('detail.more')} filled />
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

      <StackProgress objectId={project.objectId} objectName={project.objectName} onStackAgain={run => openStack(run.nights, run.combineGains)} />

      <div className="grid gap-x-5 gap-y-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        {/* The tabs, then the open tab's controls across both columns, when it needs the page's width. */}
        <div className="min-w-0 space-y-4 lg:col-span-2">
        <div role="tablist" aria-label={t('detail.tabsLabel')} className={`flex min-w-0 gap-1 overflow-x-auto border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          {tabs.map(x => (
            <button key={x.id} role="tab" type="button" aria-selected={tab === x.id} className={pageTabClass(tab === x.id, isDark)} onClick={() => setTab(x.id)}>
              {x.label}
              {x.count !== undefined && <TabCount active={tab === x.id} isDark={isDark}>{x.count}</TabCount>}
            </button>
          ))}
        </div>
        {allFrames && <div ref={setToolbarSlot} />}
        </div>
        <div className={`min-w-0 ${allFrames ? 'lg:col-span-2' : ''}`}>
          <div role="tabpanel">
            {tab === 'nights' && (
              <ProjectNightsTab
                project={project}
                isAdmin={isAdmin}
                pending={nights.isPending || update.isPending}
                onSetNights={(dates, included) => nights.mutate({ dates, included })}
                onIncludeNewNights={on => update.mutate({ includeNewNights: on })}
                onFramesChanged={() => void refresh()}
                onStack={stackable ? dates => openStack(dates) : undefined}
                onExport={stackable ? setExportNights : undefined}
                openDate={openDate}
                onOpenDate={setOpenDate}
                reviewDate={reviewDate}
                onReviewDate={setReviewDate}
                toolbarSlot={toolbarSlot}
                allFrames={allFrames}
                onAllFrames={setAllFrames}
                reviewAll={reviewAll}
                onReviewAllStarted={() => setReviewAll(false)}
              />
            )}
            {tab === 'pictures' && (
              <ProjectPicturesTab project={project} isAdmin={isAdmin} pending={update.isPending} onSetFinal={finalImageId => update.mutate({ finalImageId })} onAdd={isAdmin && !stacking && withSubs.length > 0 ? openAdd : undefined} />
            )}
            {tab === 'notes' && (
              <ProjectNotesTab project={project} isAdmin={isAdmin} pending={update.isPending} onSave={notes => update.mutate({ notes })} />
            )}
          </div>
        </div>

        {/* After the nights on a phone. */}
        <div className={`min-w-0 space-y-3 ${allFrames ? 'hidden' : ''}`} data-testid="project-tonight">
          {comet && <CometPanel libraryObjectId={project.objectId} timeZone={site.data?.timezone || undefined} />}
          <ProjectSidePanel>
            <ObjectIntegrationSection
              objectId={project.objectId}
              isAdmin={isAdmin}
              compact
              totalSec={project.exposureSec}
              startFolded
              ownOnly
              footer={(
                <div className={`space-y-1.5 text-xs ${quiet}`}>
                  {project.goal && <GoalBar goal={project.goal} />}
                  {/* The share of the time that can be stacked here. A goal has the bar to itself. */}
                  {!project.goal && project.subFrames > 0 && project.subFrameSec < project.exposureSec && (
                    <div aria-hidden="true" className={`h-1.5 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
                      <div className="h-full rounded-full bg-slate-500" style={{ width: `${(project.subFrameSec / project.exposureSec) * 100}%` }} />
                    </div>
                  )}
                  {project.subFrameSec < project.exposureSec && (
                    <p>{project.subFrames > 0 ? t('detail.timeWithSubs', { time: formatDuration(project.subFrameSec) }) : t('detail.noSubs')}</p>
                  )}
                  {elsewhereSec >= 60 && <p>{t('detail.timeElsewhere', { time: formatDuration(elsewhereSec), object: project.objectName })}</p>}
                  {/* The goals are the object's and count all its nights, which is worth saying once nights are left out. */}
                  {leavesNightsOut && <p>{t('detail.goalsOf', { object: project.objectName })}</p>}
                  <NightsAtThisPace objectId={project.objectId} />
                </div>
              )}
              suggestionTarget={entry?.type?.trim() ? {
                objectType: entry.type,
                magnitude,
                majorAxisArcmin: entry.majorAxisArcmin ?? null,
                minorAxisArcmin: entry.minorAxisArcmin ?? null,
                bortleClass: site.data?.bortleClass ?? null,
              } : null}
            />
            {/* Advice for choosing what to shoot: of no use once the data is in. */}
            {filterAdvice && ['planning', 'collecting', 'needsSubs'].includes(project.status) && <FilterAdviceCard recommendations={filterAdvice} />}
            {entry && (
              <AboutCard
                catalogId={entry.id || project.objectId}
                objectName={project.objectName}
                magnitude={magnitude}
                distanceLy={entry.distanceLy ?? null}
                size={entry.size || formatAngularSize(entry.majorAxisArcmin, entry.minorAxisArcmin)}
              />
            )}
          </ProjectSidePanel>
        </div>
      </div>

      {stackNights && (
        <StackModal
          objectId={project.objectId}
          objectName={project.objectName}
          initialNights={stackNights}
          initialCombineGains={stackCombineGains}
          onClose={() => { setStackNights(null); void refresh(); }}
        />
      )}
      {exportNights && (
        <StackingExportModal objectId={project.objectId} initialNights={exportNights} onClose={() => setExportNights(null)} />
      )}
      {addNights && (
        <UploadProcessedModal
          isOpen
          onClose={() => setAddNights(null)}
          objectId={project.objectId}
          date={[...addNights].sort().at(-1)!}
          initialDates={addNights}
        />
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
