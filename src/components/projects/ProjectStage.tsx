import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { BOARD_STAGES, moveBoardProject, type BoardProject, type BoardStage, type ProjectStage as Column } from '../../lib/api/board';
import { PROJECTS_QUERY_KEY } from '../../lib/api/projects';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';

/** A project's column, as a chip. Amber for the one you can act on now, emerald once done. */
export function StageChip({ stage }: { stage: BoardStage }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const tone = stage === 'ready' || stage === 'review' || stage === 'publish'
    ? isDark ? 'bg-accent-500/15 text-accent-400' : 'bg-accent-500/15 text-accent-700'
    : stage === 'published'
      ? isDark ? 'bg-emerald-500/10 text-emerald-400' : 'bg-emerald-500/10 text-emerald-700'
      : stage === 'processing'
        ? isDark ? 'bg-violet-500/15 text-violet-300' : 'bg-violet-500/10 text-violet-700'
        : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600';
  return <span className={`inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-xs font-medium ${tone}`}>{t(`board.stage.${stage}`)}</span>;
}

/** Moves a project to another column from its own page, as the card's menu does on the board. */
export function StagePicker({ card }: { card: BoardProject }) {
  const { t } = useTranslation('projects');
  const queryClient = useQueryClient();
  const move = useMutation({
    mutationFn: (stage: Column | null) => moveBoardProject(card.id, stage),
    onSettled: () => queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY }),
  });
  return (
    <div className="flex items-center gap-1.5">
      <Select
        size="sm"
        aria-label={t('board.moveTo', { name: card.name })}
        value={card.stage}
        disabled={move.isPending}
        onChange={e => move.mutate(e.target.value as Column)}
      >
        {BOARD_STAGES.filter(s => s !== 'new').map(s => <option key={s} value={s}>{t(`board.stage.${s}`)}</option>)}
      </Select>
      {card.movedAt && (
        <Button size="sm" variant="quiet" disabled={move.isPending} onClick={() => move.mutate(null)} title={t('board.autoHint')}>{t('board.auto')}</Button>
      )}
    </div>
  );
}
