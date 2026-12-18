/**
 * One telescope, as a backup source: a row in the Telescopes panel.
 *
 * It answers "is this one covered?": when it last handed files over, and whether it will do it
 * again on its own. Connection state is said once. An online telescope shows its round-trip time
 * and nothing else; only an offline or unconfigured one carries a word for it, so the row that
 * needs attention is the one that looks different. The telescope's own color is a stripe on the
 * left, never a dot beside a status, where it read as a second status (orange looked like a warning).
 *
 * While this telescope is being synced its progress (`progress`) sits under the facts.
 */
import type { ReactNode } from 'react';
import { Tip } from '../ui/Tip';
import { useTranslation } from 'react-i18next';
import { RefreshCw, Usb, Network, Pencil } from 'lucide-react';
import { formatTransport } from '../../lib/api/library';
import type { ConnectionType } from '../../lib/api/telescopes';
import { formatInterval, formatRelativeTime } from '../../lib/timeFormat';
import { formatNumber } from '../../lib/formatLocale';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { Button } from '../ui/Button';

export interface TelescopeCardModel {
  id: string;
  name: string;
  color: string;
  hostname: string;
  configured: boolean;
  online: boolean;
  latencyMs: number | null;
  transportKind: ConnectionType;
  /** Finish time of the most recent successful sync for this telescope, from
   *  sync history. Null when it has never completed one. */
  lastSyncAt: string | null;
  /** The history has not arrived yet, so `lastSyncAt` being null does not mean "never". */
  lastSyncPending?: boolean;
  /** Scheduler settings from the telescope profile. Undefined while the profile
   *  list is still loading, which reads as "not shown" rather than "off". */
  autoSync?: { enabled: boolean; intervalMinutes: number };
}

interface Props {
  telescope: TelescopeCardModel;
  isDark: boolean;
  /** Imports hold one global lock, so any running import disables every button.
   *  The row whose telescope is mid-run says so, rather than looking broken. */
  importRunning: boolean;
  runningTelescopeId: string | null;
  pending: boolean;
  onSync: () => void;
  /** Opens the same editor as Settings, Telescopes. Omit to hide the button. */
  onEdit?: () => void;
  /** The live progress of this telescope's run, shown under the row while it syncs. */
  progress?: ReactNode;
}

export function TelescopeCard({
  telescope: tel, isDark, importRunning, runningTelescopeId, pending, onSync, onEdit, progress,
}: Props) {
  const { t } = useTranslation('library');
  const { isNight } = useTheme();
  const isThisOne = importRunning && runningTelescopeId === tel.id;
  const disabled = !tel.online || !tel.configured || importRunning || pending;
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const dim = !tel.configured || !tel.online;

  const title = !tel.configured
    ? t('telescopeCard.notConfigured')
    : !tel.online
      ? t('telescopeCard.unreachable')
      : importRunning && !isThisOne
        ? t('telescopeCard.anotherSyncRunning')
        : t('telescopeCard.syncNow');

  return (
    <li className={`relative flex gap-4 px-5 py-4 ${isThisOne ? (isDark ? 'bg-slate-800/30' : 'bg-slate-50') : ''}`}>
      {/* The telescope's own color, the same one its history rows and charts use. */}
      <span
        aria-hidden="true"
        className={`w-1 shrink-0 self-stretch rounded-full ${dim ? 'opacity-40' : ''}`}
        style={{ backgroundColor: nightSafeColor(tel.color, isNight) }}
      />

      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 sm:flex-nowrap">
          {/* A fixed name column on wider screens, so the sync facts sit next to the name
              instead of drifting to the far edge of a wide window. */}
          <div className="min-w-0 flex-1 basis-full sm:w-72 sm:flex-none sm:basis-auto">
            <div className="flex items-center gap-2">
              <span className={`truncate font-medium ${
                dim ? muted : isDark ? 'text-slate-100' : 'text-slate-800'
              }`}>
                {tel.name}
              </span>
              <StatusWord online={tel.online} configured={tel.configured} isDark={isDark} />
            </div>
            {tel.configured && (
              <p className={`mt-0.5 flex min-w-0 items-center gap-1.5 text-xs ${muted}`}>
                {tel.transportKind === 'local'
                  ? <Usb className="h-3 w-3 shrink-0" aria-hidden="true" />
                  : <Network className="h-3 w-3 shrink-0" aria-hidden="true" />}
                <span className="truncate">
                  {formatTransport(tel.transportKind)}
                  {' · '}{tel.hostname}
                  {tel.online && tel.latencyMs != null && ` · ${t('telescopeCard.latencyMs', { value: formatNumber(tel.latencyMs) })}`}
                </span>
              </p>
            )}
          </div>

          <dl className="flex shrink-0 gap-6 text-sm">
            <div className="min-w-[7.5rem]">
              <dt className={`text-[0.625rem] font-semibold uppercase tracking-[0.12em] ${muted}`}>
                {t('telescopeCard.lastSyncLabel')}
              </dt>
              <dd className={`mt-0.5 tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                {tel.lastSyncAt
                  ? formatRelativeTime(tel.lastSyncAt)
                  : tel.lastSyncPending ? '…' : t('telescopeCard.neverSynced')}
              </dd>
            </div>
            {tel.autoSync && (
              <div className="min-w-[6rem]">
                <dt className={`text-[0.625rem] font-semibold uppercase tracking-[0.12em] ${muted}`}>
                  {t('telescopeCard.autoSyncLabel')}
                </dt>
                <dd className={`mt-0.5 ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                  {tel.autoSync.enabled
                    ? t('telescopeCard.every', { interval: formatInterval(tel.autoSync.intervalMinutes) })
                    : t('telescopeCard.off')}
                </dd>
              </div>
            )}
          </dl>

          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Button
              variant="secondary"
              size="sm"
              onClick={onSync}
              disabled={disabled}
              title={title}
              aria-label={isThisOne ? t('telescopeCard.syncingName', { name: tel.name }) : t('telescopeCard.syncNameNow', { name: tel.name })}
              // One width for "Sync" and "Syncing", so the facts columns line up from row to row.
              className="min-w-[6.5rem] justify-center"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isThisOne || pending ? 'animate-spin' : ''}`} aria-hidden="true" />
              {isThisOne ? t('telescopeCard.syncing') : t('telescopeCard.sync')}
            </Button>
            {onEdit && (
              <Tip text={t('telescopeCard.edit')} describe={false} className="inline-flex">
                <button
                  type="button"
                  onClick={onEdit}
                  aria-label={t('telescopeCard.editName', { name: tel.name })}
                  className={`flex h-9 w-9 items-center justify-center rounded-xl transition-colors ${
                    isDark ? 'text-slate-500 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                  }`}
                >
                  <Pencil className="h-4 w-4" />
                </button>
              </Tip>
            )}
          </div>
        </div>

        {isThisOne && progress}
      </div>
    </li>
  );
}

/** Only the states that need attention get a word. Online is the normal case and says nothing. */
function StatusWord({ online, configured, isDark }: { online: boolean; configured: boolean; isDark: boolean }) {
  const { t } = useTranslation('library');
  if (configured && online) return null;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[0.625rem] font-semibold uppercase tracking-wider ${
      isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'
    }`}>
      {configured && <span className={`h-1.5 w-1.5 rounded-full ${isDark ? 'bg-slate-500' : 'bg-slate-400'}`} />}
      {configured ? t('telescopeCard.offline') : t('telescopeCard.notSetUp')}
    </span>
  );
}
