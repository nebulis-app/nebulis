import type { ReactNode } from 'react';
import { Tip } from './ui/Tip';
import { Trans, useTranslation } from 'react-i18next';
import { AlertCircle, Info, RotateCcw } from 'lucide-react';
import type { ImportSkip, ImportSkipReason } from '../lib/api/library';
import { formatBytes } from '../lib/utils';
import { formatNumber } from '../lib/formatLocale';
import { skipReasonText } from '../lib/libText';

/**
 * Skip reasons that turning on "Archive everything" actually rescues.
 *
 * The rest cannot be fixed by that switch and must not be advertised as if they
 * could: `deleted-session` is a session the user deleted, `date-dropped` is a
 * choice they made in the review step, and `undecodable-session-folder` is a
 * folder whose name yielded no target or date. Keep in sync with the archive
 * branch of classifyImportFile in server/lib/library/importFilter.ts.
 *
 * `non-observation-folder` is a special case and is marked `false` here too.
 * Archive mode does now keep those folders, but it copies them into the
 * library's archive rather than importing them, and the count is folders
 * rather than files, so it cannot be added to a files-and-bytes total. The
 * scan simply stops reporting them once archive mode is on, and the wizard
 * says what will happen to them instead.
 *
 * A `Record` over every `ImportSkipReason`, not a `Set`, so adding a reason to
 * the union above without adding it here is a compile error rather than a
 * silent "not rescuable" default.
 */
const ARCHIVE_RESCUABLE: Record<ImportSkipReason, boolean> = {
  'not-a-real-file': false,
  'processing-artifact': true,
  'failed-frame': true,
  'non-observation-folder': false,
  'undecodable-session-folder': false,
  'deleted-session': false,
  'date-dropped': false,
  'sub-frames-disabled': true,
  'sub-folder-preview': true,
  'thumbnails-disabled': true,
  'jpg-disabled': true,
  'fits-disabled': true,
  'videos-disabled': true,
  'damaged-fits': false,
  'damaged-image': false,
  'unsupported-type': true,
};

/**
 * Accounts for files an import found but will not bring in.
 *
 * Without it the only signal is a file count lower than what is on the source,
 * which reads as the import losing files rather than as a setting doing its job.
 * Shared by the folder-import wizard (scan preview) and the backup status page
 * (telescope imports, live and historical) so all of them explain a gap in the
 * same words. The wording is `skippedNotice.reasons` in library.json, in step with SKIP_LABELS in
 * server/lib/library/importFilter.ts.
 */
export function SkippedNotice({
  skipped,
  isDark,
  heading,
  excludedFolders,
  onInspect,
  onReviewDeletedSessions,
  archiveHint = true,
  layout = 'inline',
}: {
  skipped: ImportSkip[] | null | undefined;
  isDark: boolean;
  /** Override the default lead-in. Use the past tense for a finished run. */
  heading?: (total: number) => string;
  /** Names behind the `non-observation-folder` count, when the caller has them
   *  (the folder-import scan does; a finished telescope import does not). */
  excludedFolders?: string[];
  /** Show an info button on each line whose skip carries filenames, opening a
   *  list of them. Omitted on the folder-import wizard, which has no such view. */
  onInspect?: (skip: ImportSkip) => void;
  /** Show a restore button on the "deleted sessions" line. Omitted where there
   *  is nothing to restore against. */
  onReviewDeletedSessions?: () => void;
  /** Offer "Archive everything" as the way to bring skipped files across. Off for a linked folder, which has
   *  no archive mode: nothing is copied, so there is nothing to archive. */
  archiveHint?: boolean;
  /** `panel` draws a card with one table row per reason (the backup page). The default `inline`
   *  is the quiet note used inside the import wizards and the sync details. */
  layout?: 'inline' | 'panel';
}) {
  const { t } = useTranslation('library');
  if (!skipped || skipped.length === 0) return null;
  const total = skipped.reduce((n, s) => n + s.count, 0);
  const rescuable = skipped.filter(s => ARCHIVE_RESCUABLE[s.reason]);
  const rescuableBytes = rescuable.reduce((n, s) => n + (s.bytes ?? 0), 0);
  const rescuableCount = rescuable.reduce((n, s) => n + s.count, 0);
  const lead = heading
    ? heading(total)
    : t('skippedNotice.defaultLead', { count: total });

  const hint = archiveHint && rescuableBytes > 0 ? (
    rescuableCount === total ? (
      <Trans
        i18nKey="skippedNotice.archiveHintAll"
        ns="library"
        values={{ size: formatBytes(rescuableBytes) }}
        components={{ 1: <span className="font-medium" /> }}
      />
    ) : (
      <Trans
        i18nKey="skippedNotice.archiveHintSome"
        ns="library"
        values={{ count: rescuableCount, size: formatBytes(rescuableBytes) }}
        components={{ 1: <span className="font-medium" /> }}
      />
    )
  ) : null;

  if (layout === 'panel') {
    return (
      <SkippedPanel
        skipped={skipped}
        isDark={isDark}
        lead={lead}
        hint={hint}
        onInspect={onInspect}
        onReviewDeletedSessions={onReviewDeletedSessions}
      />
    );
  }

  return (
    <div className={`p-3 rounded-xl text-sm text-left ${isDark ? 'bg-slate-800/60 text-slate-300' : 'bg-slate-50 text-slate-600'}`}>
      <div className="flex items-start gap-2">
        <AlertCircle className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-slate-400' : 'text-slate-400'}`} />
        <div className="space-y-1">
          <span>{lead}</span>
          <ul className="space-y-0.5">
            {skipped.map(s => {
              const canRestore = s.reason === 'deleted-session' && !!onReviewDeletedSessions;
              const canInspect = !canRestore && !!onInspect && (s.samples?.length ?? 0) > 0;
              return (
                <li key={s.reason} className={isDark ? 'text-slate-400' : 'text-slate-500'}>
                  {formatNumber(s.count)} {skipReasonText(s)}
                  {/* Size is omitted when it is 0, which means "not measured"
                      (a remote listing without sizes, or a history row written
                      before sizes were tallied) rather than "empty". */}
                  {s.bytes ? ` (${formatBytes(s.bytes)})` : ''}
                  {s.reason === 'non-observation-folder' && excludedFolders && excludedFolders.length > 0 && (
                    <span className="font-mono">: {excludedFolders.join(', ')}</span>
                  )}
                  {canRestore && (
                    <button
                      type="button"
                      onClick={onReviewDeletedSessions}
                      className={`ml-1.5 inline-flex items-center gap-1 align-baseline text-xs font-medium transition-colors ${
                        isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-700'
                      }`}
                    >
                      <RotateCcw className="h-3 w-3" />
                      {t('skippedNotice.review')}
                    </button>
                  )}
                  {canInspect && (
                    <Tip text={t('skippedNotice.showFileNames')} describe={false} className="ml-1 inline-flex translate-y-[1px]">
                      <button
                        type="button"
                        onClick={() => onInspect(s)}
                        aria-label={t('skippedNotice.showLabel', { label: s.label })}
                        className={`items-center transition-colors ${
                          isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-400 hover:text-slate-600'
                        }`}
                      >
                        <Info className="h-3.5 w-3.5" />
                      </button>
                    </Tip>
                  )}
                </li>
              );
            })}
          </ul>
          {hint && (
            <p className={`pt-1 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{hint}</p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The backup page's form: a card headed by the total, then one row per reason with its count and
 * size in their own columns, so the numbers line up and the reasons read down the left. The file
 * names and the restore step stay one click away on each row.
 */
function SkippedPanel({
  skipped, isDark, lead, hint, onInspect, onReviewDeletedSessions,
}: {
  skipped: ImportSkip[];
  isDark: boolean;
  lead: string;
  hint: ReactNode;
  onInspect?: (skip: ImportSkip) => void;
  onReviewDeletedSessions?: () => void;
}) {
  const { t } = useTranslation('library');
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const link = `inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
    isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
  }`;

  return (
    <section className={`rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      <h2 className={`flex items-center gap-2 px-5 pb-2 pt-4 text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
        <AlertCircle className={`h-4 w-4 shrink-0 ${muted}`} aria-hidden="true" />
        {lead.replace(/:\s*$/, '')}
      </h2>
      <table className="w-full text-sm">
        <tbody className={`divide-y ${isDark ? 'divide-slate-800/70' : 'divide-slate-100'}`}>
          {skipped.map(s => {
            const canRestore = s.reason === 'deleted-session' && !!onReviewDeletedSessions;
            const canInspect = !canRestore && !!onInspect && (s.samples?.length ?? 0) > 0;
            return (
              <tr key={s.reason}>
                <td className={`py-2 pl-5 pr-3 first-letter:uppercase sm:pl-11 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{skipReasonText(s)}</td>
                <td className={`w-px whitespace-nowrap px-3 py-2 text-right tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                  {formatNumber(s.count)}
                  {/* On a phone the size sits under the count, so the reason keeps the width. */}
                  {s.bytes ? <span className={`block text-xs sm:hidden ${muted}`}>{formatBytes(s.bytes)}</span> : null}
                </td>
                {/* Blank when 0, which means "not measured" rather than "empty". */}
                <td className={`hidden w-px whitespace-nowrap px-3 py-2 text-right tabular-nums sm:table-cell sm:pl-6 ${muted}`}>{s.bytes ? formatBytes(s.bytes) : ''}</td>
                <td className="w-px whitespace-nowrap py-1.5 pl-1 pr-3 text-right sm:pl-6 sm:pr-4">
                  {canRestore && (
                    <button type="button" onClick={onReviewDeletedSessions} className={link}>
                      <RotateCcw className="h-3 w-3" aria-hidden="true" />
                      {t('skippedNotice.review')}
                    </button>
                  )}
                  {canInspect && (
                    <button
                      type="button"
                      onClick={() => onInspect(s)}
                      aria-label={t('skippedNotice.showLabel', { label: s.label })}
                      className={link}
                    >
                      <Info className="h-3.5 w-3.5" aria-hidden="true" />
                      <span className="hidden sm:inline">{t('skippedNotice.showFiles')}</span>
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {hint && (
        <p className={`border-t py-3 pl-5 pr-5 text-xs sm:pl-11 ${isDark ? 'border-slate-800 text-slate-400' : 'border-slate-100 text-slate-500'}`}>
          {hint}
        </p>
      )}
    </section>
  );
}
