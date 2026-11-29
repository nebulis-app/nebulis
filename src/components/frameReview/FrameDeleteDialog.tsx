/**
 * The only confirmation for removing sub-frame files.
 *
 * It names the count in the title and on the button, says where the files go, and requires an
 * explicit tick when some of them are the person's own originals in a linked folder. A sub-frame
 * has no trash behind it, so this dialog is the last chance to say so.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { useTheme } from '../../hooks/useTheme';
import { deleteLibraryFile } from '../../lib/api/library';
import { isLinkedPath } from '../../lib/linkedPaths';

interface Props {
  /** Every path to delete, in the order the person selected them. */
  paths: string[];
  onCancel: () => void;
  /**
   * Called once the loop finished: the paths that went, and the paths that did not together with
   * why. The caller needs the path, not a sentence about it, to leave the failures selected.
   */
  onFinished: (removed: string[], failures: Array<{ path: string; message: string }>) => void;
}

/** The folder every path lives in, shown relative so a long library path still fits. */
function folderOf(paths: string[]): string {
  const first = paths[0] ?? '';
  const cut = first.lastIndexOf('/');
  return cut > 0 ? first.slice(0, cut) : first;
}

export function FrameDeleteDialog({ paths, onCancel, onFinished }: Props) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const [linkedConfirmed, setLinkedConfirmed] = useState(false);
  const [pending, setPending] = useState(false);

  const linkedCount = paths.filter(isLinkedPath).length;
  const total = paths.length;
  const needsTick = linkedCount > 0 && !linkedConfirmed;

  const remove = async () => {
    setPending(true);
    const removed: string[] = [];
    const failures: Array<{ path: string; message: string }> = [];
    // One at a time on purpose: the server holds the library lock per file, and a partial result
    // that names every failure is worth more than a faster parallel run that hides them.
    for (const path of paths) {
      try {
        await deleteLibraryFile(path, { deleteLinked: isLinkedPath(path) });
        removed.push(path);
      } catch (err) {
        failures.push({ path, message: err instanceof Error ? err.message : String(err) });
      }
    }
    setPending(false);
    onFinished(removed, failures);
  };

  return (
    <Modal
      isOpen
      onClose={pending ? () => undefined : onCancel}
      title={t('observationDetail.frameReview.delete.title', { count: total })}
      className={`mx-4 w-full max-w-md space-y-4 rounded-2xl border p-6 ${
        isDark ? 'border-slate-800 bg-slate-900' : 'bg-white shadow-xl'
      }`}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" aria-hidden="true" />
        <div className="min-w-0 space-y-2">
          <h2 className={`text-base font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
            {t('observationDetail.frameReview.delete.title', { count: total })}
          </h2>
          <p className={`text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {t('observationDetail.frameReview.delete.body', { count: total, folder: folderOf(paths) })}
          </p>
          {linkedCount > 0 && (
            <label className={`flex items-start gap-2 text-sm ${isDark ? 'text-amber-300' : 'text-amber-800'}`}>
              <input
                type="checkbox"
                checked={linkedConfirmed}
                onChange={e => setLinkedConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-amber-500"
              />
              <span>
                {t('observationDetail.frameReview.delete.linked', { count: linkedCount })}{' '}
                {t('observationDetail.frameReview.delete.confirmLinked')}
              </span>
            </label>
          )}
        </div>
      </div>

      <div className="flex justify-end gap-3">
        {/* Cancel holds the default focus: Enter on a dialog that deletes files should not delete them. */}
        <button
          type="button"
          onClick={onCancel}
          disabled={pending}
          data-autofocus
          className={`rounded-xl px-4 py-2 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
            isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          {t('observationDetail.frameReview.delete.cancel')}
        </button>
        <button
          type="button"
          onClick={() => void remove()}
          disabled={pending || needsTick}
          className="flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-red-500 disabled:cursor-not-allowed disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
        >
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          {t('observationDetail.frameReview.delete.confirm', { count: total })}
        </button>
      </div>
    </Modal>
  );
}
