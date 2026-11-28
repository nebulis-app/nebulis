/**
 * The one bar that acts on a selection: three decisions, then deleting, then clearing.
 *
 * It appears only when something is selected. Before this, eight buttons of equal weight sat under
 * the list at all times, four of them selection shortcuts and four of them actions, and the
 * destructive one sat beside the ordinary ones. Here the order is the hierarchy: the decision you
 * make most, the one that undoes it, then the one that cannot be undone.
 */
import { useTranslation } from 'react-i18next';
import { Trash2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';

interface Props {
  /**
   * Pins the bar to the bottom of the viewport. Only worth it when the list is longer than the
   * screen: on a short night the bar would float over the very rows it is about.
   */
  pinned: boolean;
  selectedCount: number;
  /** Selected rows the current filter hides. Acting on them without saying so would be a surprise. */
  hiddenCount: number;
  busy: boolean;
  /** What the last action did, including any frames it could not save. */
  report: string | null;
  onKeep: () => void;
  onReject: () => void;
  onFollowGrade: () => void;
  onDelete: () => void;
  onClear: () => void;
  /** Puts back what the last bulk action did. Shown beside its result. */
  onUndo?: () => void;
}

export function FrameActionBar({
  pinned, selectedCount, hiddenCount, busy, report, onKeep, onReject, onFollowGrade, onDelete, onClear, onUndo,
}: Props) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  // The bar stays after an action so its result can be read. Without a selection and without a
  // result there is nothing to say, and a bar floating over the last rows is just in the way.
  if (selectedCount === 0 && report === null) return null;
  const nothingSelected = selectedCount === 0;

  const secondary = `rounded-lg border px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
    isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'
  }`;

  return (
    <div
      role="toolbar"
      aria-label={t('observationDetail.frameReview.action.label')}
      className={`${pinned ? 'sticky bottom-3 z-30' : ''} mt-3 flex flex-wrap items-center gap-2 rounded-xl border px-4 py-2.5 shadow-lg ${
        isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'
      }`}
    >
      <span
        role="status"
        aria-live="polite"
        className={`min-w-[12rem] flex-1 whitespace-pre-line text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
      >
        {report ?? (hiddenCount > 0
          ? t('observationDetail.frameReview.action.selectedHidden', { count: selectedCount, hidden: hiddenCount })
          : t('observationDetail.frameReview.action.selected', { count: selectedCount }))}
      </span>
      {onUndo && report !== null && (
        <button type="button" onClick={onUndo} disabled={busy} className={secondary}>
          {t('observationDetail.frameReview.action.undo')}
        </button>
      )}

      <button
        type="button"
        onClick={onKeep}
        disabled={busy || nothingSelected}
        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
          isDark ? 'bg-accent-500 text-slate-900 hover:bg-accent-400' : 'bg-action text-action-ink hover:bg-action-hover'
        }`}
      >
        {t('observationDetail.frameReview.action.keep')}
      </button>
      <button type="button" onClick={onReject} disabled={busy || nothingSelected} className={secondary}>
        {t('observationDetail.frameReview.action.reject')}
      </button>
      <button type="button" onClick={onFollowGrade} disabled={busy || nothingSelected} className={`${secondary} border-transparent`}>
        {t('observationDetail.frameReview.action.followGrade')}
      </button>

      <span className={`mx-1 h-5 w-px ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`} aria-hidden="true" />

      <button
        type="button"
        onClick={onDelete}
        disabled={busy || nothingSelected}
        className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
          isDark ? 'text-red-300 hover:bg-red-500/15' : 'text-red-700 hover:bg-red-50'
        }`}
      >
        <Trash2 className="h-3.5 w-3.5" />
        {t('observationDetail.frameReview.action.delete')}
      </button>
      <button type="button" onClick={onClear} disabled={busy} className={`${secondary} border-transparent`}>
        {t('observationDetail.frameReview.action.clear')}
      </button>
    </div>
  );
}
