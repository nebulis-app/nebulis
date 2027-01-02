import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Telescope as TelescopeIcon,
  Trash2,
  Pencil,
  LineChart,
  Archive,
  ArchiveRestore,
  ArrowRightLeft,
  Usb,
  Network,
  RefreshCw,
  Pin,
  Aperture,
  ChevronRight,
  Gamepad2,
} from 'lucide-react';
import {
  listTelescopes,
  deleteTelescope,
  updateTelescope,
  archiveTelescope,
  unarchiveTelescope,
  getAllTelescopeStatus,
  telescopePhotoUrl,
  type TelescopeProfile,
  type ConnectionType,
} from '../../lib/api/telescopes';
import { QueryFailure } from '../ui/QueryFailure';
import { triggerImport, getImportStatus, getLibraryArchive } from '../../lib/api/library';
import { isDwarfKind, isSeestarKind } from '../../lib/telescopePresets';
import { AddTelescopeModal } from './AddTelescopeModal';
import { ReassignTelescopeModal } from './ReassignTelescopeModal';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { FrameMoreMenu, type FrameMoreItem } from '../frameReview/FrameMoreMenu';
import { Tip } from '../ui/Tip';
import { TransportEditorModal } from './TransportEditorModal';
import { Sec, AddListButton } from './SettingsUI';
import { CalibrationValidityRow } from './CalibrationSettingsSection';
import type { Settings as SettingsType } from '../../types';
import { ConfirmModal } from '../ConfirmModal';

/**
 * Connection settings — the per-telescope card grid.
 *
 * After multi-telescope support landed, this section is *only* a list of
 * cards. Each row links to the Edit modal which owns the connection form,
 * password, color, and auto-import toggle. The legacy single-telescope form
 * (model/hostname/share/username/password) and the "Active" concept were
 * removed because they no longer drive any user-visible behavior:
 *  - Imports fan out across every auto-import-enabled scope (Gallery button,
 *    auto-import scheduler).
 *  - Per-session re-syncs target the captured scope, not the active one.
 *  - The status pill in the top nav probes every configured scope.
 *
 * `isActive` still lives in the database as a backwards-compat fallback for
 * any code path that hasn't been threaded through with an explicit
 * `telescopeId`, but users no longer pick it.
 */
export function ConnectionSection({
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
  const [showAddModal, setShowAddModal] = useState(false);
  const [editing, setEditing] = useState<TelescopeProfile | null>(null);
  const [reassigning, setReassigning] = useState<TelescopeProfile | null>(null);
  // Held as an id (not a snapshot) so the modal re-renders with fresh
  // pin/active state after every mutation-triggered ['telescopes'] refetch.
  const [managingTransportsId, setManagingTransportsId] = useState<string | null>(null);
  // One shared confirm dialog for both destructive actions below (archive,
  // permanent delete) rather than two near-identical pieces of state.
  const [pendingConfirm, setPendingConfirm] = useState<{ message: string; onConfirm: () => void } | null>(null);

  const telescopesQuery = useQuery({
    queryKey: ['telescopes'],
    queryFn: listTelescopes,
  });
  const telescopes = telescopesQuery.data ?? [];

  // Live reachability, polled on the same 30 s tick (and the same query key)
  // as the header pill, so this costs no extra request. The profile's
  // `activeTransportId` only says which transport selectActiveTransport WOULD
  // pick — for ftp/smb that is just "a hostname is configured", never a
  // reachability check (only `local` verifies its mount). Without folding in
  // this probe result the FTP pill stays lit forever once configured, long
  // after the telescope's Wi-Fi is gone.
  const { data: liveStatus = [] } = useQuery({
    queryKey: ['telescope-status-all'],
    queryFn: getAllTelescopeStatus,
    refetchInterval: 30_000,
  });
  const onlineById = new Map(liveStatus.map(s => [s.id, s.online]));

  // Active telescopes drive auto-import + are valid reassign targets;
  // archived ones live below in their own list with restore + reassign actions.
  const active = telescopes.filter(t => t.archivedAt === null);
  const archived = telescopes.filter(t => t.archivedAt !== null);
  const managingTransports = telescopes.find(t => t.id === managingTransportsId) ?? null;

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['telescopes'] });
    queryClient.invalidateQueries({ queryKey: ['settings'] });
    // Header pill ("1/3 online") + popover both read from these. Without
    // explicit invalidation here they only refresh on TanStack's 30 s tick,
    // so the user sees stale archived/deleted scopes until then.
    queryClient.invalidateQueries({ queryKey: ['telescope-status'] });
    queryClient.invalidateQueries({ queryKey: ['telescope-status-all'] });
  };

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteTelescope(id),
    onSuccess: () => { invalidateAll(); setPendingConfirm(null); },
  });

  const toggleAutoImportMutation = useMutation({
    mutationFn: ({ id, autoImportEnabled }: { id: string; autoImportEnabled: boolean }) =>
      updateTelescope(id, { autoImportEnabled }),
    onSuccess: invalidateAll,
  });

  const archiveMutation = useMutation({
    mutationFn: archiveTelescope,
    onSuccess: () => { invalidateAll(); setPendingConfirm(null); },
  });

  const unarchiveMutation = useMutation({
    mutationFn: unarchiveTelescope,
    onSuccess: invalidateAll,
  });

  // Per-row sync — fires runImport against a specific telescope. The button
  // shows a spinner while the import is running; we poll status during the
  // run so it accurately reflects the backend's state, not just whether the
  // mutation is in-flight (the mutation resolves immediately after kickoff).
  const syncMutation = useMutation({
    mutationFn: (id: string) => triggerImport({ telescopeId: id }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['import-status'] });
    },
  });
  const { data: importStatus } = useQuery({
    queryKey: ['import-status'],
    queryFn: getImportStatus,
    // Only poll while the row is showing a spinner. Once an import finishes,
    // the next status fetch flips `running` to false and polling stops.
    refetchInterval: (query) => (query.state.data?.running ? 2000 : false),
  });

  // The mutation only starts the run: why it then failed is in the status. Shown for the telescope last synced from here.
  const syncFailure = syncMutation.isSuccess && importStatus && !importStatus.running && !importStatus.canceled
    && importStatus.telescopeId === syncMutation.variables ? importStatus.error : null;

  const isAnyPending = deleteMutation.isPending
    || toggleAutoImportMutation.isPending
    || archiveMutation.isPending
    || unarchiveMutation.isPending;

  function handleArchive(profile: TelescopeProfile) {
    const sessionCount = profile.sessionCount ?? 0;
    const message = sessionCount > 0
      ? t('connectionSection.archiveConfirmWithSessions', { name: profile.name, count: sessionCount })
      : t('connectionSection.archiveConfirmNoSessions', { name: profile.name });
    setPendingConfirm({ message, onConfirm: () => archiveMutation.mutate(profile.id) });
  }

  return (
    <Sec
      title={t('connectionSection.title')}
      description={t('connectionSection.description')}
      isDark={isDark}
    >
      {showAddModal && (
        <AddTelescopeModal isDark={isDark} onClose={() => setShowAddModal(false)} />
      )}
      {editing && (
        <AddTelescopeModal
          isDark={isDark}
          existing={editing}
          onClose={() => setEditing(null)}
        />
      )}
      {reassigning && (
        <ReassignTelescopeModal
          isDark={isDark}
          source={reassigning}
          // Targets must be active and not the source itself.
          candidates={active.filter(c => c.id !== reassigning.id)}
          onClose={() => setReassigning(null)}
        />
      )}
      {managingTransports && (
        <TransportEditorModal
          isDark={isDark}
          profile={managingTransports}
          onClose={() => setManagingTransportsId(null)}
        />
      )}
      {pendingConfirm && (
        <ConfirmModal
          title={t('connectionSection.confirmTitle')}
          message={pendingConfirm.message}
          confirmLabel={t('connectionSection.confirmLabel')}
          onConfirm={pendingConfirm.onConfirm}
          onCancel={() => setPendingConfirm(null)}
          pending={deleteMutation.isPending || archiveMutation.isPending}
        />
      )}

      <div className="p-4 sm:p-5">
      {/* useMutation tracks `.error` whether or not an onError callback is
          registered, but none of these five mutations rendered it — a
          failed delete/toggle/archive/unarchive/sync silently did nothing
          from the user's perspective. One banner covering all five. */}
      {(deleteMutation.error ?? toggleAutoImportMutation.error ?? archiveMutation.error ?? unarchiveMutation.error ?? syncMutation.error) && (
        <p className="mb-3 text-sm text-red-400">
          {(() => {
            const err = deleteMutation.error ?? toggleAutoImportMutation.error ?? archiveMutation.error ?? unarchiveMutation.error ?? syncMutation.error;
            return err instanceof Error ? err.message : t('connectionSection.updateFailed');
          })()}
        </p>
      )}

      {syncFailure && <p role="alert" className={`mb-3 text-sm break-words ${isDark ? 'text-red-400' : 'text-red-600'}`}>{syncFailure}</p>}

      <div className="space-y-2 mb-3">
        <QueryFailure queries={[telescopesQuery]} compact />
        {active.map(scope => (
          <TelescopeRow
            key={scope.id}
            telescope={scope}
            isDark={isDark}
            // Undefined until the first probe lands: assume online so the
            // pills don't flash dim on initial paint.
            online={onlineById.get(scope.id) ?? true}
            onEdit={() => setEditing(scope)}
            onArchive={() => handleArchive(scope)}
            onReassign={() => setReassigning(scope)}
            onManageTransports={() => setManagingTransportsId(scope.id)}
            onToggleAutoImport={() => toggleAutoImportMutation.mutate({ id: scope.id, autoImportEnabled: !scope.autoImportEnabled })}
            onSync={() => syncMutation.mutate(scope.id)}
            // Disable sync when this telescope (or any other) is already
            // syncing — runImport holds a global lock, so a second click
            // would just fail server-side.
            isSyncingThis={!!importStatus?.running && importStatus.telescopeId === scope.id}
            isAnyImportRunning={!!importStatus?.running}
            canReassign={active.length > 1}
            isPending={isAnyPending}
          />
        ))}
      </div>

      <AddListButton isDark={isDark} onClick={() => setShowAddModal(true)}>
        {t('connectionSection.addTelescope')}
      </AddListButton>

      {/* Calibration frames are archived by the telescopes listed above and
          live on their own page, so give them a visible destination here
          rather than leaving the top nav as the only way in. The title and
          subtitle are the Calibration page's own strings, so the link can
          never drift out of step with where it lands. */}
      <div
        className={`mt-3 rounded-xl border overflow-hidden ${
          isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
        }`}
      >
      <Link
        to="/calibrations"
        className={`flex items-center gap-3 px-4 py-3 group transition-colors ${
          isDark ? 'hover:bg-slate-800/50' : 'hover:bg-accent-50/40'
        }`}
      >
        <span
          className={`flex items-center justify-center w-9 h-9 rounded-lg shrink-0 ${
            isDark ? 'bg-accent-500/10 text-accent-400' : 'bg-accent-50 text-accent-700'
          }`}
        >
          <Aperture className="w-4 h-4" />
        </span>
        <span className="flex-1 min-w-0">
          <span className={`block text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
            {t('calibrations.pageTitle', { ns: 'library' })}
          </span>
          <span className={`block text-xs leading-relaxed ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
            {t('calibrations.pageSubtitle', { ns: 'library' })}
          </span>
        </span>
        <ChevronRight
          className={`w-4 h-4 shrink-0 transition-transform group-hover:translate-x-0.5 ${
            isDark ? 'text-slate-500' : 'text-slate-400'
          }`}
        />
      </Link>
        <div className={`border-t ${isDark ? 'border-slate-800/70' : 'border-slate-100'}`}>
          <CalibrationValidityRow isDark={isDark} form={form} setForm={setForm} />
        </div>
      </div>

      {archived.length > 0 && (
        <div className="mt-7">
          {/* Same label + description typography as RowGroup (the sub-header
              strip used inside Sec elsewhere), for a consistent look even
              though this section isn't part of that bordered-row flow. */}
          <h3 className={`text-[0.625rem] font-semibold mb-1 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('connectionSection.archivedHeading')}
          </h3>
          <p className={`text-[0.75rem] leading-relaxed mb-3 ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
            {t('connectionSection.archivedDescription')}
          </p>
          <div className="space-y-2">
            {archived.map(scope => (
              <ArchivedTelescopeRow
                key={scope.id}
                telescope={scope}
                isDark={isDark}
                onUnarchive={() => unarchiveMutation.mutate(scope.id)}
                onReassign={() => setReassigning(scope)}
                onDelete={() => setPendingConfirm({
                  message: t('connectionSection.deleteConfirm', { name: scope.name }),
                  onConfirm: () => deleteMutation.mutate(scope.id),
                })}
                canReassign={active.length > 0}
                isPending={isAnyPending}
              />
            ))}
          </div>
        </div>
      )}
      </div>
    </Sec>
  );
}

/** Below Tailwind's `sm`, a row is two lines and its icon actions are one menu with words. */
const PHONE_ROW = '(max-width: 639.98px)';

/** Archive folder names that hold calibration frames. Mirrors the dark and
 *  mixed entries of CALIBRATION_FOLDER_TYPE in server/lib/library/calibrationFolders.ts. */
const CALIBRATION_ARCHIVE_FOLDERS = new Set([
  'cali_frame', 'dwarf_dark', 'darklibrary', 'dark_library', 'dark-library',
]);

/**
 * Single row in the active telescope list. The whole row is the click target
 * for Edit. Auto-import toggles inline. Archive replaces hard delete as the
 * primary "retire this scope" action — historical sessions keep their
 * attribution. Reassign opens the bulk-move modal for hardware swaps.
 */
function TelescopeRow({
  telescope,
  isDark,
  online,
  onEdit,
  onArchive,
  onReassign,
  onManageTransports,
  onToggleAutoImport,
  onSync,
  isSyncingThis,
  isAnyImportRunning,
  canReassign,
  isPending,
}: {
  telescope: TelescopeProfile;
  isDark: boolean;
  /** Live reachability from the status probe, not just "is it configured". */
  online: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onReassign: () => void;
  onManageTransports: () => void;
  onToggleAutoImport: () => void;
  onSync: () => void;
  isSyncingThis: boolean;
  isAnyImportRunning: boolean;
  canReassign: boolean;
  isPending: boolean;
}) {
  const { t } = useTranslation('settings');
  const { isNight } = useTheme();
  const isPhone = useMediaQuery(PHONE_ROW);
  const navigate = useNavigate();
  const sessions = telescope.sessionCount ?? 0;
  const transports = telescope.transports ?? [];
  // Older profiles carry the mount path in the name ("Dwarf Mini (/Volumes/X)")
  // while the line below already shows it. Trim it for display only.
  const displayName = telescope.name.replace(/\s*\(\/[^)]*\)\s*$/, '') || telescope.name;

  // Calibration frames/darks pulled in from CALI_FRAME/DWARF_DARK (Dwarf) or
  // the on-device dark library (SeeStar), never library objects, scoped to
  // this telescope (see archiveFolders.ts). Any telescope kind can have some.
  const { data: archiveData } = useQuery({
    queryKey: ['telescope-archive', telescope.id],
    queryFn: () => getLibraryArchive(telescope.id),
    staleTime: 60_000,
  });
  const calFileCount = (archiveData?.folders ?? [])
    .filter(f => CALIBRATION_ARCHIVE_FOLDERS.has(f.name.toLowerCase()))
    .reduce((sum, f) => sum + f.fileCount, 0);

  // Wi-Fi covers both network protocols, matching the pills. Counting only
  // `smb` here used to drop a Dwarf's FTP transport from the line entirely,
  // so a Dwarf with FTP + USB read as just "1 USB".
  const netCount = transports.filter(t => t.kind === 'smb' || t.kind === 'ftp').length;
  const localCount = transports.filter(t => t.kind === 'local').length;
  // Compose the secondary line. When the profile has more than one transport,
  // show the breakdown (1 Wi-Fi + 1 USB) instead of just the hostname so the
  // user can see at a glance that this telescope has both configured.
  let transportLine: string;
  if (transports.length > 1) {
    const parts: string[] = [];
    if (netCount > 0) parts.push(`${netCount} ${t('connectionSection.wifi')}`);
    if (localCount > 0) parts.push(`${localCount} ${t('connectionSection.usb')}`);
    transportLine = parts.join(' + ');
  } else if (transports.length === 1) {
    const transport = transports[0];
    transportLine = transport.kind === 'local' ? (transport.localPath || t('connectionSection.usbDriveNotSet')) : (transport.hostname || t('connectionSection.noHostSet'));
  } else {
    transportLine = telescope.hostname || telescope.localPath || t('connectionSection.noTransportSet');
  }
  const autoImportTitle = telescope.autoImportEnabled ? t('connectionSection.autoImportOn') : t('connectionSection.autoImportOff');
  const syncTitle = isSyncingThis
    ? t('connectionSection.syncingNow')
    : isAnyImportRunning
      ? t('connectionSection.anotherImportRunning')
      : t('connectionSection.syncNow');
  const reassignTitle = canReassign
    ? t('connectionSection.moveSessions')
    : t('connectionSection.addAnotherToReassign');
  const rowClass = `rounded-xl border transition cursor-pointer ${
    isDark
      ? 'bg-slate-900 border-slate-700 hover:border-slate-600'
      : 'bg-white border-slate-200 hover:border-slate-300'
  } ${isPending ? 'opacity-60 pointer-events-none' : ''}`;
  const identity = (
    <>
      <span
        className="w-3 h-3 rounded-full shrink-0 ring-1 ring-black/10"
        style={{ backgroundColor: nightSafeColor(telescope.color || '#8b5cf6', isNight) }}
        aria-hidden="true"
      />
      {telescope.photoVersion ? (
        <img
          src={telescopePhotoUrl(telescope.id, telescope.photoVersion)}
          alt={t('addTelescopeModal.photoAlt', { name: telescope.name })}
          className="w-10 h-8 shrink-0 object-contain"
          loading="lazy"
        />
      ) : (
        <TelescopeIcon className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
      )}
      <div className="flex-1 min-w-0">
        <div className={`flex items-center ${isPhone ? 'flex-wrap gap-x-2 gap-y-1' : 'gap-2'}`}>
          <div className={`text-sm font-medium ${isPhone ? 'min-w-0 break-words' : 'truncate'} ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
            {displayName}
          </div>
          <Tip text={t('connectionSection.manageConnections')} describe={false} className="inline-flex shrink-0">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); onManageTransports(); }}
              aria-label={t('connectionSection.manageConnections')}
              className={`shrink-0 ${isDark ? 'hover:opacity-80' : 'hover:opacity-80'}`}
            >
              <TransportPills telescope={telescope} isDark={isDark} online={online} />
            </button>
          </Tip>
        </div>
        <div className={`text-xs ${isPhone ? 'break-words' : 'truncate'} ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
          {telescope.model} · {transportLine} · {t('connectionSection.sessionCount', { count: sessions })}
          {calFileCount > 0 && ` · ${t('connectionSection.calibrationFileCount', { count: calFileCount })}`}
        </div>
      </div>
    </>
  );
  const autoImport = (
    <>
      <span className={`${isPhone ? '' : 'hidden sm:inline '}text-[0.6875rem] ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
        {t('connectionSection.autoImportLabel')}
      </span>
      <Tip text={autoImportTitle} describe={false} className="inline-flex shrink-0">
        <button
          type="button"
          role="switch"
          aria-checked={telescope.autoImportEnabled}
          aria-label={autoImportTitle}
          onClick={(e) => { e.stopPropagation(); onToggleAutoImport(); }}
          disabled={isPending}
          className={`relative inline-flex h-4 w-7 items-center rounded-full transition shrink-0 ${
            telescope.autoImportEnabled
              ? 'bg-accent-500'
              : isDark ? 'bg-slate-700' : 'bg-slate-300'
          } ${isPending ? 'opacity-50' : ''}`}
        >
          <span className={`inline-block h-3 w-3 transform rounded-full bg-white transition ${
            telescope.autoImportEnabled ? 'translate-x-3.5' : 'translate-x-0.5'
          }`} />
        </button>
      </Tip>
    </>
  );

  if (isPhone) {
    // The icons' own words, for a screen with no room for seven of them and no hover to name them.
    const items: FrameMoreItem[] = [
      ...(isSeestarKind(telescope.kind)
        ? [{ id: 'control', label: t('connectionSection.menu.control'), icon: Gamepad2, onSelect: () => navigate(`/control/${encodeURIComponent(telescope.id)}`) }]
        : []),
      { id: 'trends', label: t('connectionSection.menu.trends'), icon: LineChart, onSelect: () => navigate(`/telescopes/${encodeURIComponent(telescope.id)}/trends`) },
      ...(calFileCount > 0
        ? [{ id: 'calibration', label: t('connectionSection.menu.calibration'), icon: Aperture, onSelect: () => navigate(`/calibrations?scope=${encodeURIComponent(telescope.id)}`) }]
        : []),
      { id: 'edit', label: t('connectionSection.menu.edit'), icon: Pencil, disabled: isPending, onSelect: onEdit },
      { id: 'sync', label: t('connectionSection.menu.sync'), icon: RefreshCw, title: isAnyImportRunning ? syncTitle : undefined, disabled: isAnyImportRunning || isPending, onSelect: onSync },
      { id: 'reassign', label: t('connectionSection.menu.reassign'), icon: ArrowRightLeft, title: canReassign ? undefined : reassignTitle, disabled: !canReassign || isPending, onSelect: onReassign },
      { id: 'archive', label: t('connectionSection.menu.archive'), icon: Archive, disabled: isPending, onSelect: onArchive },
    ];
    return (
      <div onClick={onEdit} className={`px-4 py-3 ${rowClass}`}>
        <div className="flex items-center gap-3">{identity}</div>
        <div className="mt-2 flex items-center gap-3">
          {autoImport}
          {isSyncingThis && (
            <span className="flex min-w-0 items-center gap-1 text-[0.6875rem] text-emerald-500">
              <RefreshCw className="w-3 h-3 shrink-0 animate-spin" aria-hidden="true" />
              {t('connectionSection.syncingNow')}
            </span>
          )}
          {/* The menu is portaled, but React still bubbles its clicks here: without this they would open the editor. */}
          <div className="ml-auto shrink-0" onClick={(e) => e.stopPropagation()}>
            <FrameMoreMenu filled tip={false} label={t('connectionSection.menu.actionsFor', { name: displayName })} items={items} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={onEdit}
      className={`flex items-center gap-3 px-4 py-3 ${rowClass}`}
    >
      {identity}
      {autoImport}
      <span className={`hidden sm:block w-px h-5 shrink-0 ${isDark ? 'bg-slate-700/70' : 'bg-slate-200'}`} aria-hidden="true" />
      {isSeestarKind(telescope.kind) && (
        <Link
          to={`/control/${encodeURIComponent(telescope.id)}`}
          onClick={(e) => e.stopPropagation()}
          title={t('connectionSection.controlTelescope')}
          aria-label={t('connectionSection.controlTelescope')}
          className={`p-1.5 rounded-lg transition ${
            isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-accent-400' : 'hover:bg-slate-100 text-slate-500 hover:text-accent-600'
          }`}
        >
          <Gamepad2 className="w-3.5 h-3.5" />
        </Link>
      )}
      <Link
        to={`/telescopes/${encodeURIComponent(telescope.id)}/trends`}
        onClick={(e) => e.stopPropagation()}
        title={t('connectionSection.trends')}
        aria-label={t('connectionSection.trends')}
        className={`p-1.5 rounded-lg transition ${
          isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-accent-400' : 'hover:bg-slate-100 text-slate-500 hover:text-accent-600'
        }`}
      >
        <LineChart className="w-3.5 h-3.5" />
      </Link>
      {calFileCount > 0 && (
        <Link
          to={`/calibrations?scope=${encodeURIComponent(telescope.id)}`}
          onClick={(e) => e.stopPropagation()}
          title={t('connectionSection.viewCalibration')}
          className={`p-1.5 rounded-lg transition ${
            isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-accent-400' : 'hover:bg-slate-100 text-slate-500 hover:text-accent-600'
          }`}
        >
          <Aperture className="w-3.5 h-3.5" />
        </Link>
      )}
      <Tip text={t('connectionSection.editTelescope')} describe={false} className="inline-flex">
        <button
          onClick={(e) => { e.stopPropagation(); onEdit(); }}
          disabled={isPending}
          aria-label={t('connectionSection.editTelescope')}
          className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
            isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-accent-400' : 'hover:bg-slate-100 text-slate-500 hover:text-accent-600'
          }`}
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
      </Tip>
      <Tip text={syncTitle} describe={false} className="inline-flex">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onSync(); }}
          disabled={isAnyImportRunning || isPending}
          aria-label={syncTitle}
          className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
            isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-emerald-400' : 'hover:bg-slate-100 text-slate-500 hover:text-emerald-600'
          }`}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isSyncingThis ? 'animate-spin text-emerald-500' : ''}`} />
        </button>
      </Tip>
      <Tip text={reassignTitle} describe={false} className="inline-flex">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onReassign(); }}
          disabled={!canReassign || isPending}
          aria-label={reassignTitle}
          className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
            isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-violet-400' : 'hover:bg-slate-100 text-slate-500 hover:text-violet-600'
          }`}
        >
          <ArrowRightLeft className="w-3.5 h-3.5" />
        </button>
      </Tip>
      <Tip text={t('connectionSection.archiveTelescope')} describe={false} className="inline-flex">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onArchive(); }}
          disabled={isPending}
          aria-label={t('connectionSection.archiveTelescope')}
          className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
            isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-accent-400' : 'hover:bg-slate-100 text-slate-500 hover:text-accent-600'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
        </button>
      </Tip>
    </div>
  );
}

/**
 * Archived row — visually muted, separate action set. No edit on click since
 * editing a retired profile rarely makes sense; restore first if you want
 * to change connection details.
 */
function ArchivedTelescopeRow({
  telescope,
  isDark,
  onUnarchive,
  onReassign,
  onDelete,
  canReassign,
  isPending,
}: {
  telescope: TelescopeProfile;
  isDark: boolean;
  onUnarchive: () => void;
  onReassign: () => void;
  onDelete: () => void;
  canReassign: boolean;
  isPending: boolean;
}) {
  const { t } = useTranslation('settings');
  const { isNight } = useTheme();
  const isPhone = useMediaQuery(PHONE_ROW);
  const sessions = telescope.sessionCount ?? 0;
  const archivedReassignTitle =
    sessions === 0 ? t('connectionSection.noSessionsToMove')
      : canReassign ? t('connectionSection.moveSessionsToAnother')
        : t('connectionSection.addOrRestoreToMove');
  return (
    <div
      className={`flex items-center gap-3 px-4 py-3 rounded-xl border transition opacity-70 ${
        isDark ? 'bg-slate-900/30 border-slate-800/60' : 'bg-slate-50/60 border-slate-200/60'
      } ${isPending ? 'pointer-events-none' : ''}`}
    >
      <span
        className="w-3 h-3 rounded-full shrink-0 ring-1 ring-black/10 grayscale"
        style={{ backgroundColor: nightSafeColor(telescope.color || '#8b5cf6', isNight) }}
        aria-hidden="true"
      />
      <TelescopeIcon className={`w-4 h-4 shrink-0 ${isDark ? 'text-slate-600' : 'text-slate-400'}`} />
      <div className="flex-1 min-w-0">
        <div className={`text-sm font-medium ${isPhone ? 'break-words' : 'truncate'} ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
          {telescope.name}
        </div>
        <div className={`text-xs ${isPhone ? 'break-words' : 'truncate'} ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
          {telescope.model} · {t('connectionSection.sessionCount', { count: sessions })} · {t('connectionSection.archivedRowInfo')}
        </div>
      </div>
      {isPhone ? (
        <FrameMoreMenu
          filled
          tip={false}
          label={t('connectionSection.menu.actionsFor', { name: telescope.name })}
          items={[
            { id: 'reassign', label: t('connectionSection.menu.reassign'), icon: ArrowRightLeft, title: !canReassign || sessions === 0 ? archivedReassignTitle : undefined, disabled: !canReassign || isPending || sessions === 0, onSelect: onReassign },
            { id: 'restore', label: t('connectionSection.menu.restore'), icon: ArchiveRestore, disabled: isPending, onSelect: onUnarchive },
            { id: 'delete', label: t('connectionSection.deletePermanently'), icon: Trash2, danger: true, disabled: isPending, onSelect: onDelete },
          ]}
        />
      ) : (
        <>
        <Tip text={archivedReassignTitle} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={onReassign}
            disabled={!canReassign || isPending || sessions === 0}
            aria-label={archivedReassignTitle}
            className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
              isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-violet-400' : 'hover:bg-slate-100 text-slate-500 hover:text-violet-600'
            }`}
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
          </button>
        </Tip>
        <Tip text={t('connectionSection.restoreTelescope')} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={onUnarchive}
            disabled={isPending}
            aria-label={t('connectionSection.restoreTelescope')}
            className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
              isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-accent-400' : 'hover:bg-slate-100 text-slate-500 hover:text-accent-600'
            }`}
          >
            <ArchiveRestore className="w-3.5 h-3.5" />
          </button>
        </Tip>
        <Tip text={t('connectionSection.deletePermanently')} describe={false} className="inline-flex">
          <button
            type="button"
            onClick={onDelete}
            disabled={isPending}
            aria-label={t('connectionSection.deletePermanently')}
            className={`p-1.5 rounded-lg transition disabled:opacity-30 disabled:cursor-not-allowed ${
              isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-red-400' : 'hover:bg-slate-100 text-slate-500 hover:text-red-600'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </Tip>
        </>
      )}
    </div>
  );
}

/** Small pills showing how each telescope is reachable.
 *
 *  The pill names the *medium*, not the protocol: "Wi-Fi" or "USB". SMB and
 *  FTP are both "Wi-Fi" because that is the only distinction a user can act
 *  on. Nobody chooses FTP over SMB. The device decides (Seestar serves SMB,
 *  Dwarf serves FTP) and the real question is only ever "over the air, or over
 *  the cable?". Naming one vendor's wire protocol in the pill while hiding the
 *  other's was the inconsistency. The protocol still appears in the tooltip
 *  for support, and the setup screen already words it this way ("Wi-Fi (FTP)"
 *  / "Wi-Fi (SMB)" in AddTelescopeModal).
 *
 *  At most one network pill renders. A profile carrying both an SMB and an FTP
 *  row is a leftover from an earlier edit, not a device with two radios, so
 *  showing two identical "Wi-Fi" pills would read as a rendering bug. FTP wins
 *  that tiebreak, matching selectActiveTransport's own ranking. */
function TransportPills({ telescope, isDark, online }: { telescope: TelescopeProfile; isDark: boolean; online: boolean }) {
  const isDwarf = isDwarfKind(telescope.kind);
  const transports = telescope.transports ?? [];
  const smbTransport = !isDwarf ? transports.find(t => t.kind === 'smb') : undefined;
  const ftpTransport = transports.find(t => t.kind === 'ftp');
  const localTransport = transports.find(t => t.kind === 'local');

  // One network transport, preferring FTP the way selectActiveTransport does.
  const netTransport = ftpTransport ?? smbTransport;
  const hasLocal = !!localTransport;

  // If the transports array is empty (an older profile that hasn't been
  // re-read yet) fall back to the legacy mirror column so the row still shows
  // something rather than going blank.
  const fallbackKind = !netTransport && !hasLocal ? telescope.connectionType : null;

  const netKind: ConnectionType | null = netTransport?.kind
    ?? (fallbackKind === 'ftp' || fallbackKind === 'smb' ? fallbackKind : null);
  const showLocal = hasLocal || fallbackKind === 'local';
  if (!netKind && !showLocal) return null;

  // Active transport: highlight the one selectActiveTransport picked. When
  // only one transport is configured it's trivially active.
  //
  // `activeTransportId` alone is NOT a liveness signal. selectActiveTransport
  // verifies the mount for `local` transports, but for ftp/smb it only checks
  // that a hostname string is non-empty, and it caches its pick for 30 s. So a
  // Dwarf whose Wi-Fi has been gone for an hour still reports its FTP
  // transport as "active". Fold in the probe result, which does test
  // reachability (with failure hysteresis), so an unreachable telescope dims
  // every pill instead of advertising a connection that isn't there.
  const activeId = telescope.activeTransportId;
  const noActive = activeId === null || !online;
  const soleTransport = transports.length === 1;
  const isNetActive = !!netTransport && (soleTransport || netTransport.id === activeId);
  const isLocalActive = hasLocal && (soleTransport || localTransport?.id === activeId);

  const pinnedId = telescope.pinnedTransportId;

  return (
    <div className="flex items-center gap-1 shrink-0">
      {netKind && <TransportPill kind={netKind} active={!noActive && isNetActive} pinned={!!netTransport && netTransport.id === pinnedId} offline={!online} isDark={isDark} isServer={telescope.kind === 'other'} />}
      {showLocal && <TransportPill kind="local" active={!noActive && isLocalActive} pinned={localTransport?.id === pinnedId} offline={!online} isDark={isDark} isServer={telescope.kind === 'other'} />}
    </div>
  );
}

function TransportPill({ kind, active, pinned, offline, isDark, isServer }: { kind: ConnectionType; active: boolean; pinned: boolean; offline: boolean; isDark: boolean; isServer: boolean }) {
  const { t } = useTranslation('settings');
  const Icon = kind === 'local' ? Usb : Network;
  const label = kind === 'local' ? t('connectionSection.usb') : t('connectionSection.wifi');
  // Protocol is tooltip-only detail: it is not something the user picks, but
  // it is the first thing worth knowing when a connection misbehaves.
  const detail = kind === 'ftp' ? t('connectionSection.wifiFtp') : kind === 'smb' ? t('connectionSection.wifiSmb') : t('connectionSection.usb');
  // Bright tones for the active transport (sky-blue for the network ones,
  // amber for USB) and a muted slate tone for the inactive ones, so the eye
  // lands on the transport actually in use.
  const tone = !active
    ? (isDark ? 'bg-slate-800/60 text-slate-500 border-slate-700/60' : 'bg-slate-100 text-slate-400 border-slate-200')
    : kind === 'local'
      ? (isDark ? 'bg-amber-500/15 text-amber-300 border-amber-500/30' : 'bg-amber-50 text-amber-700 border-amber-200')
      : (isDark ? 'bg-sky-500/15 text-sky-300 border-sky-500/30' : 'bg-sky-50 text-sky-700 border-sky-200');
  // Offline wins over the pinned/active wording: a pinned transport on an
  // unreachable telescope is still configured, but saying it's "the transport
  // to use" reads as a live connection.
  // A NAS or PC sharing a folder is a server, not a telescope: each has its own sentence, since the grammar differs too.
  const context = isServer ? 'server' : undefined;
  const title = offline
    ? t('connectionSection.pillOffline', { detail, context })
    : pinned
      ? t('connectionSection.pillPinned', { detail })
      : active
        ? t('connectionSection.pillActive', { detail, context })
        : t('connectionSection.pillInactive', { detail });
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[0.625rem] font-medium border ${tone}`} title={title}>
      {pinned && <Pin className="w-2.5 h-2.5" />}
      <Icon className="w-2.5 h-2.5" />
      {label}
    </span>
  );
}
