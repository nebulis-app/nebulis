import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, X } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useUpdateInstall } from '../hooks/useUpdateInstall';

/**
 * App-wide "update available" banner. Mounted once at the shell level. Renders
 * nothing unless the server reports a desktop update is available. A non-
 * mandatory banner can be dismissed for the session; a mandatory one cannot.
 */
export function UpdateBanner() {
  const { theme } = useTheme();
  const isDark = theme !== 'light';
  const { t } = useTranslation('common');
  const [dismissed, setDismissed] = useState(false);
  const { status, apply, install, notesUrl, unansweredKey } = useUpdateInstall();

  if (!status || status.platform === null || !status.updateAvailable) return null;
  if (dismissed && !status.mandatory) return null;

  // Windows must finish staging before Install is meaningful.
  const canInstall = status.platform !== 'win-x64' || status.staged;
  const buildSuffix = status.latestBuild ? ` ${t('softwareUpdate.buildSuffix', { ns: 'settings', build: status.latestBuild })}` : '';
  const requiredSuffix = status.mandatory ? ` ${t('softwareUpdate.required', { ns: 'settings' })}` : '';

  return (
    <div
      role="status"
      className={`flex items-center gap-3 px-4 py-2 text-sm border-b ${
        isDark ? 'bg-accent-500/15 border-accent-500/30 text-slate-100' : 'bg-accent-50 border-accent-200 text-slate-800'
      }`}
    >
      <Download className={`w-4 h-4 flex-shrink-0 ${isDark ? 'text-accent-400' : 'text-accent-600'}`} />
      {install === 'unanswered' ? (
        <span className="flex-1 min-w-0">{t(unansweredKey, { ns: 'settings' })}</span>
      ) : (
        <span className="flex-1 min-w-0 truncate">
          {t('updateBanner.available', { version: status.latestVersion, buildSuffix, requiredSuffix })}
          {status.platform === 'win-x64' && status.staged && ` ${t('softwareUpdate.installNoteWindowsStaged', { ns: 'settings' })}`}
          {status.platform === 'win-x64' && !status.staged && (
            status.lastError ? ` ${t('updateBanner.downloadFailed', { error: status.lastError })}` : ` ${t('updateBanner.downloading')}`
          )}
        </span>
      )}
      {notesUrl && (
        <a
          href={notesUrl}
          target="_blank"
          rel="noreferrer"
          className={`hidden sm:inline text-xs ${isDark ? 'text-accent-300' : 'text-accent-700'} hover:underline`}
        >
          {t('softwareUpdate.whatsNew', { ns: 'settings' })}
        </a>
      )}
      <button
        type="button"
        onClick={() => apply.mutate()}
        disabled={!canInstall || apply.isPending || install === 'installing'}
        className={`flex-shrink-0 px-3 py-1 rounded-lg text-[0.8125rem] font-semibold transition-colors ${
          isDark ? 'bg-accent-500 text-slate-950 hover:bg-accent-400' : 'bg-accent-600 text-white hover:bg-accent-500'
        } disabled:opacity-50`}
      >
        {install === 'installing'
          ? t('softwareUpdate.installing', { ns: 'settings' })
          : apply.isPending
            ? t('softwareUpdate.starting', { ns: 'settings' })
            : t('updateBanner.install')}
      </button>
      {!status.mandatory && (
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label={t('updateBanner.dismiss')}
          className={`flex-shrink-0 p-1 rounded-lg ${isDark ? 'hover:bg-slate-700/50' : 'hover:bg-slate-200'}`}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
