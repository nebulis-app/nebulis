import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { GripVertical, Loader2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Button } from '../ui/Button';
import { buttonClass } from '../ui/buttonClass';
import { Select } from '../ui/Select';
import { QueryFailure } from '../ui/QueryFailure';
import { heldFailure } from '../../lib/failedQuery';
import { ProjectPicture } from './ProjectPicture';
import { GoalBar } from './GoalBar';
import { PublishedLinks } from '../share/PublishedLinks';
import { BOARD_STAGES, getBoard, moveBoardProject, type BoardProject, type BoardStage, type ProjectStage } from '../../lib/api/board';
import { PROJECTS_QUERY_KEY, updateProject, type LooseObject } from '../../lib/api/projects';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';

/** How many cards a column shows before "Show all": a long Published column would push the rest off the page. */
const COLUMN_LIMIT = 12;
const DOT: Record<BoardStage, string> = {
  new: 'bg-slate-400', collecting: 'bg-sky-400', ready: 'bg-accent-500', processing: 'bg-violet-400',
  review: 'bg-sky-500', publish: 'bg-emerald-500', published: 'bg-emerald-400', paused: 'bg-slate-500',
};

interface Props {
  isAdmin: boolean;
  onStart: (row: LooseObject) => void;
  onAdd: (row: LooseObject) => void;
}

/**
 * Every project in a column of the processing flow, and the data no project holds yet. A project moves by itself as
 * Nebulis learns of it (a goal reached, a picture added, the project finished, a picture published); the owner drags
 * it, or picks a column from its menu, for the rest.
 */
export function ProjectBoard({ isAdmin, onStart, onAdd }: Props) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState<Set<BoardStage>>(new Set());
  const board = useQuery({ queryKey: [...PROJECTS_QUERY_KEY, 'board'], queryFn: getBoard });
  const refresh = () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
  const move = useMutation({ mutationFn: ({ id, stage }: { id: string; stage: ProjectStage | null }) => moveBoardProject(id, stage), onSettled: refresh });
  const finish = useMutation({ mutationFn: (id: string) => updateProject(id, { finished: true }), onSettled: refresh });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    const stage = over?.id as BoardStage | undefined;
    const card = board.data?.projects.find(p => p.id === active.id);
    if (!card || !stage || stage === 'new' || stage === card.stage) return;
    move.mutate({ id: card.id, stage });
  };

  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  if (board.isLoading) return <Loader2 className="h-5 w-5 animate-spin text-slate-400" />;
  if (!board.data) return <QueryFailure queries={[heldFailure(board)]} />;
  const data = board.data;

  const column = (stage: BoardStage) => {
    const cards = stage === 'new' ? [] : data.projects.filter(p => p.stage === stage);
    const count = stage === 'new' ? data.loose.total : cards.length;
    const all = open.has(stage);
    const shownCards = all ? cards : cards.slice(0, COLUMN_LIMIT);
    const shownLoose = all ? data.loose.objects : data.loose.objects.slice(0, COLUMN_LIMIT);
    const hidden = (stage === 'new' ? data.loose.objects.length : cards.length) - (stage === 'new' ? shownLoose.length : shownCards.length);
    return (
      <Column key={stage} stage={stage} droppable={isAdmin && stage !== 'new'}>
        <div className="flex items-center gap-2 px-1">
          <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT[stage]}`} />
          <h2 className="flex-1 text-sm font-semibold">{t(`board.stage.${stage}`)}</h2>
          <span className={`rounded-full px-2 text-xs font-semibold tabular-nums ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>{formatNumber(count)}</span>
        </div>
        <p className={`px-1 text-xs ${quiet}`}>{t(`board.hint.${stage}`)}</p>
        {stage === 'new'
          ? shownLoose.map(row => <LooseCard key={row.objectId} row={row} isAdmin={isAdmin} onStart={onStart} onAdd={onAdd} />)
          : shownCards.map(p => (
            <ProjectCard
              key={p.id}
              project={p}
              isAdmin={isAdmin}
              busy={move.isPending || finish.isPending}
              onMove={stage => move.mutate({ id: p.id, stage })}
              onFinish={() => finish.mutate(p.id)}
            />
          ))}
        {count === 0 && <p className={`px-1 py-4 text-center text-xs ${quiet}`}>{t('board.emptyColumn')}</p>}
        {hidden > 0 && (
          <Button size="sm" variant="quiet" onClick={() => setOpen(new Set([...open, stage]))}>{t('board.showAll', { count: hidden })}</Button>
        )}
      </Column>
    );
  };

  return (
    <div className="space-y-3">
      <p className={`text-sm ${quiet}`}>{t('board.intro')}</p>
      {(move.isError || finish.isError) && <p role="alert" className="text-sm text-rose-500">{t('saveFailed')}</p>}
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <div className="flex items-start gap-3 overflow-x-auto pb-4">
          {BOARD_STAGES.map(column)}
        </div>
      </DndContext>
    </div>
  );
}

function Column({ stage, droppable, children }: { stage: BoardStage; droppable: boolean; children: React.ReactNode }) {
  const { isDark } = useTheme();
  const { setNodeRef, isOver } = useDroppable({ id: stage, disabled: !droppable });
  const paused = stage === 'paused';
  return (
    <section
      ref={setNodeRef}
      aria-label={stage}
      className={`flex w-64 shrink-0 flex-col gap-2 rounded-2xl border p-2.5 transition-colors ${paused ? 'border-dashed' : ''} ${
        isOver ? 'border-accent-500 bg-accent-500/5' : isDark ? 'border-slate-800 bg-slate-900/40' : 'border-slate-200 bg-slate-50'
      }`}
    >
      {children}
    </section>
  );
}

const cardClass = (isDark: boolean, flagged = false) =>
  `flex flex-col gap-2 rounded-xl border p-2.5 ${flagged ? 'border-accent-500/60' : isDark ? 'border-slate-800' : 'border-slate-200'} ${isDark ? 'bg-slate-900' : 'bg-white'}`;

function CardTop({ objectId, pictureUrl, title, subtitle, to }: { objectId: string; pictureUrl: string | null; title: string; subtitle: string | null; to: string }) {
  const { isDark } = useTheme();
  return (
    <div className="flex items-center gap-2.5">
      <ProjectPicture objectId={objectId} pictureUrl={pictureUrl} className={`h-11 w-11 shrink-0 rounded-lg ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`} />
      <div className="min-w-0">
        <Link to={to} className="block text-sm font-semibold leading-tight hover:underline">{title}</Link>
        {subtitle && <p className={`truncate text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{subtitle}</p>}
      </div>
    </div>
  );
}

function LooseCard({ row, isAdmin, onStart, onAdd }: { row: LooseObject; isAdmin: boolean; onStart: (r: LooseObject) => void; onAdd: (r: LooseObject) => void }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <article className={cardClass(isDark)}>
      <CardTop objectId={row.objectId} pictureUrl={null} title={row.objectName} subtitle={row.objectName === row.objectId ? null : row.objectId} to={`/object/${encodeURIComponent(row.objectId)}`} />
      <p className={`text-xs tabular-nums ${quiet}`}>
        {row.nights.length > 0 ? `${t('nights', { count: row.nights.length })} · ${formatDuration(row.exposureSec)}` : t('loose.noNights')}
      </p>
      {row.nights[0] && <p className={`text-xs ${quiet}`}>{t('board.lastNight', { date: formatDate(new Date(`${row.nights[0]}T12:00:00`), { dateStyle: 'medium' }) })}</p>}
      {isAdmin && (
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => onStart(row)}>{t('loose.start')}</Button>
          {row.projects.length > 0 && row.nights.length > 0 && <Button size="sm" variant="quiet" onClick={() => onAdd(row)}>{t('loose.add')}</Button>}
        </div>
      )}
    </article>
  );
}

function ProjectCard({ project: p, isAdmin, busy, onMove, onFinish }: {
  project: BoardProject;
  isAdmin: boolean;
  busy: boolean;
  onMove: (stage: ProjectStage | null) => void;
  onFinish: () => void;
}) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: p.id, disabled: !isAdmin });
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const reprocess = p.stage === 'published' && p.nightsSincePublished > 0;
  const day = (iso: string) => formatDate(new Date(iso), { dateStyle: 'medium' });
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined;
  return (
    <article ref={setNodeRef} style={style} className={`${cardClass(isDark, reprocess)} ${isDragging ? 'relative z-10 shadow-lg ring-2 ring-accent-500' : ''}`}>
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <CardTop objectId={p.objectId} pictureUrl={p.pictureUrl} title={p.name} subtitle={p.name === p.objectName ? null : p.objectName} to={`/projects/${p.id}`} />
        </div>
        {isAdmin && (
          <button
            type="button"
            {...listeners}
            {...attributes}
            aria-label={t('board.drag', { name: p.name })}
            className={`-mr-1 cursor-grab rounded-lg p-1 ${quiet} hover:bg-slate-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500`}
          >
            <GripVertical className="h-4 w-4" />
          </button>
        )}
      </div>
      <p className={`text-xs tabular-nums ${quiet}`}>{t('nights', { count: p.nights.length })} · {formatDuration(p.exposureSec)}</p>

      {p.stage === 'collecting' && p.goal && <GoalBar goal={p.goal} />}
      {p.stage === 'ready' && (
        <>
          {p.unstackedNights > 0 && <p className={`text-xs ${quiet}`}>{t('unstacked', { count: p.unstackedNights })}</p>}
          {p.goal && p.goal.leftSec === 0 && <Chip tone="good">{t('goalMet')}</Chip>}
          {isAdmin && <Button size="sm" variant="secondary" disabled={busy} onClick={() => onMove('processing')}>{t('board.startProcessing')}</Button>}
        </>
      )}
      {p.stage === 'processing' && p.movedAt && <Chip tone="violet">{t('board.since', { date: day(p.movedAt) })}</Chip>}
      {p.stage === 'review' && isAdmin && <Button size="sm" variant="secondary" disabled={busy} onClick={onFinish}>{t('board.markFinal')}</Button>}
      {p.stage === 'publish' && <Link to={`/projects/${p.id}`} className={buttonClass('secondary', 'sm', isDark, 'self-start')}>{t('board.toPublish')}</Link>}
      {p.stage === 'published' && (
        <div className="flex items-center gap-2">
          <PublishedLinks publication={p.publication} />
          {p.publication && <span className={`text-xs ${quiet}`}>{day([p.publication.astrobinAt, p.publication.redditAt].filter((d): d is string => !!d).sort()[0] ?? p.updatedAt)}</span>}
        </div>
      )}
      {reprocess && (
        <>
          <Chip tone="amber">{t('board.nightsSince', { count: p.nightsSincePublished })}</Chip>
          {isAdmin && <Button size="sm" variant="quiet" disabled={busy} onClick={() => onMove('ready')}>{t('board.reprocess')}</Button>}
        </>
      )}

      {isAdmin && (
        <div className="flex items-center gap-1.5">
          <Select
            size="sm"
            className="min-w-0 flex-1"
            aria-label={t('board.moveTo', { name: p.name })}
            value={p.stage}
            disabled={busy}
            onChange={e => onMove(e.target.value as ProjectStage)}
          >
            {BOARD_STAGES.filter(s => s !== 'new').map(s => <option key={s} value={s}>{t(`board.stage.${s}`)}</option>)}
          </Select>
          {p.movedAt && (
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => onMove(null)} title={t('board.autoHint')}>{t('board.auto')}</Button>
          )}
        </div>
      )}
    </article>
  );
}

function Chip({ tone, children }: { tone: 'good' | 'amber' | 'violet'; children: React.ReactNode }) {
  const { isDark } = useTheme();
  const cls = {
    good: isDark ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-500/10 text-emerald-700',
    amber: isDark ? 'bg-accent-500/15 text-accent-400' : 'bg-accent-500/15 text-accent-700',
    violet: isDark ? 'bg-violet-500/15 text-violet-300' : 'bg-violet-500/10 text-violet-700',
  }[tone];
  return <span className={`self-start rounded-lg px-2 py-0.5 text-xs font-medium ${cls}`}>{children}</span>;
}
