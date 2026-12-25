/**
 * The state after the library server stops answering.
 *
 * This used to be the server's own `Internal error` printed at the owner with
 * nothing to click. Nebulis is a desktop app on the owner's own LAN, so this
 * state is a Tuesday: the copy says what to check, Retry re-runs the query, and
 * the System Log is one link away. The raw message stays available behind one
 * disclosure for a bug report, but it is never the first thing read.
 */
import { AlertCircle, RotateCw, ScrollText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

interface Props {
  isDark: boolean;
  isFetching: boolean;
  /** What could not be loaded. The library, unless said otherwise. */
  title?: string;
  /** The server's message, shown only inside the Details disclosure. */
  message: string;
  onRetry: () => void;
  /** The System Log is admin-only; a viewer gets the retry path without a dead link. */
  showLog?: boolean;
  className?: string;
}

export function LoadFailure({ isDark, isFetching, title, message, onRetry, showLog = false, className = '' }: Props) {
  const { t } = useTranslation('library');
  return (
    <div
      role="alert"
      className={`mx-auto max-w-xl rounded-2xl border px-6 py-10 text-center ${
        isDark ? 'bg-slate-900 border-slate-800 text-slate-400' : 'bg-white border-slate-200 text-slate-500'
      } ${className}`}
    >
      <AlertCircle className="w-10 h-10 mx-auto text-accent-500" />
      <h2 className={`mt-4 text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>
        {title ?? t('gallery.loadFailureTitle')}
      </h2>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed">{t('gallery.loadFailureBody')}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={onRetry}
          disabled={isFetching}
          className="inline-flex items-center gap-2 rounded-xl bg-action px-5 py-2.5 text-sm font-semibold text-action-ink transition hover:bg-action-hover disabled:opacity-50"
        >
          <RotateCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} />
          {isFetching ? t('gallery.retrying') : t('gallery.retry')}
        </button>
        {showLog && (
          <Link
            to="/settings?tab=log"
            className={`inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-medium ring-1 ring-inset transition ${
              isDark ? 'text-slate-200 ring-slate-700 hover:bg-slate-800' : 'text-slate-700 ring-slate-200 hover:bg-slate-50'
            }`}
          >
            <ScrollText className="w-4 h-4" />
            {t('gallery.openSystemLog')}
          </Link>
        )}
      </div>
      <details className="mt-6 text-left">
        <summary className={`cursor-pointer text-xs font-medium ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t('gallery.errorDetails')}
        </summary>
        <p className={`mt-2 break-words rounded-lg px-3 py-2 font-mono text-xs ${
          isDark ? 'bg-slate-950 text-slate-400' : 'bg-slate-50 text-slate-600'
        }`}>
          {message}
        </p>
      </details>
    </div>
  );
}
