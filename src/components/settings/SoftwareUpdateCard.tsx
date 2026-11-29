import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RefreshCw, Download, CheckCircle2, AlertTriangle } from 'lucide-react';
import type { Settings as SettingsType } from '../../types';
import { checkForUpdate } from '../../lib/api/update';
import { Sec, Row, Seg, Toggle } from './SettingsUI';
import { ChangelogModal } from '../ChangelogModal';
import { autoUpdateDescriptionKey } from '../../lib/updateInstall';
import { useUpdateInstall } from '../../hooks/useUpdateInstall';
import { WhatsNewForVersion } from '../help/WhatsNewForVersion';

/**
 * Software Updates settings card. Self-contained: it owns the /meta/update
 * query and the check / install mutations. The channel selector writes through
 * the parent form so it saves with the rest of Settings.
 *
 * On non-desktop builds (web, Docker) the server reports platform=null and we
 * show an explanatory note instead of update controls.
 */
export function SoftwareUpdateCard({
  isDark,
  form,
  setForm,
}: {
  isDark: boolean;
  form: Partial<SettingsType>;
  setForm: React.Dispatch<React.SetStateAction<Partial<SettingsType>>>;
}) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const { status, apply, install, notesUrl, unansweredKey } = useUpdateInstall();
  const channel = form.updateChannel ?? 'stable';
  const [showHistory, setShowHistory] = useState(false);
  const [showWhatsNew, setShowWhatsNew] = useState(false);

  const check = useMutation({
    mutationFn: checkForUpdate,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['update-status'] }),
  });

  const isDesktop = status ? status.platform !== null : false;

  // Run one check when this panel is opened on a desktop build. This is a
  // foreground, user-initiated check (the user navigated here), not background
  // polling, so it respects the auto-update-off default while making the
  // panel always reflect current status. It also gives the Windows tray's
  // "Check for Updates" (which opens this page) a working check.
  const didAutoCheck = useRef(false);
  useEffect(() => {
    if (isDesktop && !didAutoCheck.current) {
      didAutoCheck.current = true;
      check.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDesktop]);
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const strong = isDark ? 'text-slate-200' : 'text-slate-700';
  return (
    <Sec
      title={t('softwareUpdate.title')}
      description={t('softwareUpdate.description')}
      isDark={isDark}
    >
      {/* A plain padded block, not a second card: `Sec` already draws the card,
          and the status area is free-form rather than a run of rows. */}
      <div className={`px-5 py-5 space-y-3 border-b ${isDark ? 'border-slate-800/70' : 'border-slate-100'}`}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className={`text-sm font-medium ${strong}`}>{t('softwareUpdate.currentVersion')}</div>
            {status ? (
              <>
                <div className={`text-xs mt-0.5 ${muted}`}>
                  Nebulis {status.currentVersion}{status.currentBuild ? ` (${status.currentBuild})` : ''}
                </div>
                <div className="flex items-center gap-3 mt-1">
                  <button
                    type="button"
                    onClick={() => setShowWhatsNew(true)}
                    className={`text-xs ${isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-500'} hover:underline`}
                  >
                    {t('softwareUpdate.whatsNew')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowHistory(true)}
                    className={`text-xs ${isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-500'} hover:underline`}
                  >
                    {t('softwareUpdate.releaseNotes')}
                  </button>
                </div>
              </>
            ) : (
              <div className={`text-xs mt-0.5 ${muted}`}>{t('softwareUpdate.loading')}</div>
            )}
          </div>
          {isDesktop && (
            <button
              type="button"
              onClick={() => check.mutate()}
              disabled={check.isPending}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[0.8125rem] font-medium border transition-colors ${
                isDark
                  ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50'
              } disabled:opacity-50`}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${check.isPending ? 'animate-spin' : ''}`} />
              {check.isPending ? t('softwareUpdate.checking') : t('softwareUpdate.checkForUpdates')}
            </button>
          )}
        </div>

        {!isDesktop && status && (
          <p className={`text-xs leading-relaxed ${muted}`}>
            {t('softwareUpdate.nonDesktopNote')}
          </p>
        )}

        {isDesktop && status?.updateAvailable && (
          <div
            className={`flex items-start gap-3 p-3 rounded-lg ${
              isDark ? 'bg-accent-500/10 border border-accent-500/30' : 'bg-accent-50 border border-accent-200'
            }`}
          >
            <Download className={`w-4 h-4 mt-0.5 flex-shrink-0 ${isDark ? 'text-accent-400' : 'text-accent-600'}`} />
            <div className="flex-1 min-w-0">
              <div className={`text-sm font-medium ${strong}`}>
                {t('softwareUpdate.versionAvailable', { version: status.latestVersion })}
                {status.latestBuild && ` ${t('softwareUpdate.buildSuffix', { build: status.latestBuild })}`}
                {status.mandatory && ` ${t('softwareUpdate.required')}`}
              </div>
              <div className={`text-xs mt-0.5 ${muted}`}>
                {status.platform === 'win-x64'
                  ? status.staged
                    ? t('softwareUpdate.installNoteWindowsStaged')
                    : t('softwareUpdate.installNoteWindowsDownloading')
                  : t('softwareUpdate.installNoteOther')}
              </div>
              {notesUrl && (
                <a
                  href={notesUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={`text-xs mt-1 inline-block ${isDark ? 'text-accent-400' : 'text-accent-600'} hover:underline`}
                >
                  {t('softwareUpdate.whatsNew')}
                </a>
              )}
              {install === 'unanswered' && (
                <p className={`text-[0.8125rem] mt-1 ${isDark ? 'text-accent-300' : 'text-accent-700'}`} role="status">
                  {t(unansweredKey)}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => apply.mutate()}
              disabled={apply.isPending || install === 'installing' || (status.platform === 'win-x64' && !status.staged)}
              className={`flex-shrink-0 px-3 py-1.5 rounded-lg text-[0.8125rem] font-semibold transition-colors ${
                isDark ? 'bg-accent-500 text-slate-950 hover:bg-accent-400' : 'bg-accent-600 text-white hover:bg-accent-500'
              } disabled:opacity-50`}
            >
              {install === 'installing' ? t('softwareUpdate.installing') : apply.isPending ? t('softwareUpdate.starting') : t('softwareUpdate.installNow')}
            </button>
          </div>
        )}

        {/* Up to date: only when a check has happened, found nothing, and the
            last check didn't error. Without this the button looked like it "did
            nothing" when actually it just found no newer version. */}
        {isDesktop && status && !status.updateAvailable && status.lastCheckedAt && !status.lastError && (
          <div className={`flex items-center gap-2 text-xs ${muted}`}>
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            {t(`softwareUpdate.upToDate_${channel}`)}
            {status.latestVersion
              ? ` (${status.latestVersion}${status.latestBuild ? `, ${t('softwareUpdate.buildSuffix', { build: status.latestBuild })}` : ''}).`
              : '.'}
          </div>
        )}

        {/* The check ran but the server couldn't complete it (bad signature,
            network, no build for this platform). Surfacing this means the
            button never silently does nothing. */}
        {isDesktop && status?.lastError && !status.updateAvailable && (
          <div className="flex items-start gap-2 text-xs text-amber-500">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
            <span>{t('softwareUpdate.lastCheckFailed', { error: status.lastError })}</span>
          </div>
        )}

        {check.isError && (
          <div className="flex items-center gap-2 text-xs text-red-500">
            <AlertTriangle className="w-3.5 h-3.5" />
            {check.error instanceof Error ? check.error.message : t('softwareUpdate.checkFailed')}
          </div>
        )}

        {apply.isError && (
          <div className="flex items-center gap-2 text-xs text-red-500">
            <AlertTriangle className="w-3.5 h-3.5" />
            {apply.error instanceof Error ? apply.error.message : t('softwareUpdate.updateStartFailed')}
          </div>
        )}
      </div>

      {isDesktop && (
        <>
          <Row
            label={t('softwareUpdate.autoUpdate.label')}
            description={t(autoUpdateDescriptionKey(status?.platform))}
            isDark={isDark}
          >
            <Toggle
              checked={form.autoUpdateEnabled ?? false}
              onChange={v => setForm(f => ({ ...f, autoUpdateEnabled: v }))}
              label={t('softwareUpdate.autoUpdate.label')}
            />
          </Row>
          <Row
            label={t('softwareUpdate.channel.label')}
            description={t('softwareUpdate.channel.description')}
            isDark={isDark}
          >
            <Seg
              value={channel}
              options={[
                { id: 'stable', label: t('softwareUpdate.channel.stable') },
                { id: 'beta', label: t('softwareUpdate.channel.beta') },
              ]}
              onChange={(id) => setForm(f => ({ ...f, updateChannel: id }))}
              isDark={isDark}
            />
          </Row>
        </>
      )}

      <ChangelogModal
        isOpen={showHistory}
        onClose={() => setShowHistory(false)}
      />

      {status && (
        <WhatsNewForVersion
          version={status.currentVersion}
          isOpen={showWhatsNew}
          onClose={() => setShowWhatsNew(false)}
        />
      )}
    </Sec>
  );
}
