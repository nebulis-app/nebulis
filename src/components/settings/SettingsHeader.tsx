/**
 * Page header for Settings: the title, the system's current figures and the
 * install's version with Release notes, on one plain row with no banner behind
 * it — matching the Library, Gallery, Observations and Help headers.
 *
 * Stats describe the system, not a collection: users, telescopes online,
 * storage used, free space, last sync. All come from queries already running
 * elsewhere in the app (Layout's nav polls telescope status and import
 * status), so this adds no new network traffic — TanStack Query dedupes on
 * the shared query key.
 *
 * Version sits beside the Release notes button rather than in the figure row:
 * every install on the same release shows it, so it is not a fact about *this*
 * system the way Users/Storage are. It reuses WhatsNewAutoPopup's
 * 'app-version' query (also mounted at the Layout level), so still no new
 * request.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { FileText } from 'lucide-react';
import { getUsers } from '../../lib/api/auth';
import { getAllTelescopeStatus } from '../../lib/api/telescopes';
import { getSystemStorage } from '../../lib/api/storage';
import { getImportStatus } from '../../lib/api/library';
import { fetchJSON } from '../../lib/api/client';
import { formatRelativeShort } from '../../lib/timeFormat';
import { formatNumber } from '../../lib/formatLocale';
import { formatBytesCompact } from '../../lib/utils';
import type { HeaderStat } from '../ui/PageTitleRow';
import { PageTitleRow } from '../ui/PageTitleRow';
import { ChangelogModal } from '../ChangelogModal';

interface Props {
  isDark: boolean;
  /** One line describing the active tab ("Where library data lives..."). */
  subtitle: string;
  isAdmin: boolean;
}

interface VersionInfo {
  version: string;
  shortVersion: string;
  build: number;
}

export function SettingsHeader({ isDark, subtitle, isAdmin }: Props) {
  const { t } = useTranslation('settings');
  const [showChangelog, setShowChangelog] = useState(false);
  const { data: users } = useQuery({ queryKey: ['users'], queryFn: getUsers, enabled: isAdmin });
  const { data: telescopes } = useQuery({
    queryKey: ['telescope-status-all'],
    queryFn: getAllTelescopeStatus,
    refetchInterval: 30_000,
    staleTime: 25_000,
    enabled: isAdmin,
  });
  const { data: systemStorage } = useQuery({
    queryKey: ['system-storage'],
    queryFn: getSystemStorage,
    staleTime: 60 * 1000,
    enabled: isAdmin,
  });
  const { data: importStatus } = useQuery({
    queryKey: ['import-status'],
    queryFn: getImportStatus,
    refetchInterval: (query) => query.state.data?.running ? 2000 : 15_000,
    enabled: isAdmin,
  });
  const { data: versionInfo } = useQuery({
    queryKey: ['app-version'],
    queryFn: () => fetchJSON<VersionInfo>('/meta/version'),
    staleTime: 60 * 60 * 1000,
    enabled: isAdmin,
  });

  const stats: HeaderStat[] = [];
  if (isAdmin && users) {
    stats.push({ value: formatNumber(users.length), label: t('hero.users', { count: users.length }) });
  }
  if (isAdmin && telescopes) {
    const online = telescopes.filter(scope => scope.online).length;
    stats.push({ value: `${online} / ${telescopes.length}`, label: t('hero.telescopesOnline') });
  }
  if (isAdmin && systemStorage) {
    // `disk.used` is the whole system drive, most of which has nothing to do
    // with Nebulis. `dataDir.size` is an actual walk of DATA_DIR (which
    // includes the library at its default location) — the same figure
    // StorageDashboard's "App Data" tile shows. `disk.free` stays disk-level
    // on purpose: "how much room is left to grow" is a different, still
    // useful question from "how much have I used so far".
    stats.push({ value: formatBytesCompact(systemStorage.dataDir.size), label: t('hero.appData') });
    if (systemStorage.disk) {
      stats.push({ value: formatBytesCompact(systemStorage.disk.free), label: t('hero.diskFree') });
    }
  }
  if (isAdmin && importStatus?.lastRun) {
    stats.push({ value: formatRelativeShort(importStatus.lastRun), label: t('hero.lastSync') });
  }

  const hasStats = stats.length > 0;

  const actions = isAdmin && versionInfo ? (
    <>
      <span
        className={`text-xs font-medium tabular-nums ${isDark ? 'text-slate-500' : 'text-slate-400'}`}
        title={t('hero.build', { number: versionInfo.build })}
      >
        v{versionInfo.version}
      </span>
      <button
        type="button"
        onClick={() => setShowChangelog(true)}
        className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm font-medium ring-1 ring-inset transition-colors sm:px-4 ${
          isDark ? 'bg-slate-900/70 text-slate-200 ring-slate-700/60 hover:bg-slate-800' : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100'
        }`}
      >
        <FileText className="h-4 w-4" aria-hidden="true" />
        {t('hero.releaseNotes')}
      </button>
    </>
  ) : null;

  return (
    <>
      <PageTitleRow
        title={t('hero.title')}
        isDark={isDark}
        showStats={hasStats}
        stats={stats}
        // The tab's own description rides after the figures, in the slot the
        // other headers use for a date span; with no figures (a viewer, or
        // while the first requests are in) it takes the empty-hint slot so the
        // line still says what the tab is.
        note={hasStats ? subtitle || undefined : undefined}
        emptyHint={!hasStats ? subtitle || undefined : undefined}
        // Five figures plus an action row cost more scroll than they are
        // worth on a phone: the title, version and Release notes are what's
        // left there. Same call the old banner made.
        statsClassName="max-sm:hidden"
        statsBelow
        actions={actions}
      />
      <ChangelogModal isOpen={showChangelog} onClose={() => setShowChangelog(false)} />
    </>
  );
}
