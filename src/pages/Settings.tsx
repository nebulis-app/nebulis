import { useState, useMemo, useEffect } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RotateCw, CheckCircle2 } from 'lucide-react';
import { getSettings, updateSettings } from '../lib/api/settings';
import { useTheme } from '../hooks/useTheme';
import { useAuth } from '../contexts/AuthContext';
import type { Settings as SettingsType } from '../types';
import { SettingsNav } from '../components/settings/SettingsNav';
import { SettingsMenu, SettingsPageBar } from '../components/settings/SettingsMenu';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { ConfirmModal } from '../components/ConfirmModal';
import { SETTINGS_NAV, normalizeSettingsSection, visibleSettingsNav } from '../components/settings/settingsNavItems';
import { SettingsHeader } from '../components/settings/SettingsHeader';
import { GeneralSection } from '../components/settings/GeneralSection';
import { BestTargetsSection } from '../components/settings/BestTargetsSection';
import { PlannerCometsRow } from '../components/settings/PlannerCometsRow';
import { SharingSection } from '../components/settings/SharingSection';
import { LibrarySection, type LibraryPane } from '../components/settings/LibrarySection';
import { SoftwareUpdateCard } from '../components/settings/SoftwareUpdateCard';
import { UsersSection } from '../components/settings/UsersSection';
import { ConnectedDevicesSection } from '../components/settings/ConnectedDevicesSection';
import { ApiKeySection } from '../components/settings/ApiKeySection';
import { PluginsSection } from '../components/settings/PluginsSection';
import { SingleSignOnPage } from '../components/settings/SingleSignOnPage';
import { FeaturesSection } from '../components/settings/FeaturesSection';
import { ConnectionSection } from '../components/settings/ConnectionSection';
import { NightlyMaintenanceSection } from '../components/settings/NightlyMaintenanceSection';
import { CatalogSection } from '../components/settings/CatalogSection';
import type { SettingsSearchTarget } from '../components/settings/SettingsSearch';
import { DebugLoggingSection } from '../components/settings/DebugLoggingSection';
import { SkySection } from '../components/settings/SkySection';
import { StorageLocationSection } from '../components/settings/StorageLocationSection';
import { DatabaseBackupsSection } from '../components/settings/DatabaseBackupsSection';
import { LibraryCleanupSection } from '../components/settings/LibraryCleanupSection';
import { DownloadedDataSection } from '../components/settings/DownloadedDataSection';
import { LinkedFoldersSection } from '../components/settings/LinkedFoldersSection';
import { ArchiveSection } from '../components/settings/ArchiveSection';
import { SystemLogSection } from '../components/settings/SystemLogSection';
import { AlertsSection } from '../components/settings/AlertsSection';
import { DangerSection } from '../components/settings/DangerSection';
import { AboutSection } from '../components/settings/AboutSection';

export function SettingsPage() {
  const { t } = useTranslation('settings');
  const { isDark } = useTheme();
  const { isAdmin, isViewer } = useAuth();
  const queryClient = useQueryClient();

  const { data: settings, isLoading } = useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
  });

  const [form, setForm] = useState<Partial<SettingsType>>({});
  const [formInitialized, setFormInitialized] = useState(false);
  // The server value the draft was last seeded from. `['settings']` has no
  // staleTime, so it background-refetches on window focus; tracking this lets
  // us adopt fresh server data when the draft is untouched instead of letting
  // `isDirty` flip true (and Save post a stale snapshot) for edits another
  // admin / the iOS client made.
  const [syncedSettings, setSyncedSettings] = useState<Partial<SettingsType> | null>(null);
  // The address says which page is open: `tab` is the group, `section` its sub-page, and `find` a setting to scroll to and flash.
  // So a link from anywhere lands on the right page, also from inside Settings, and Back returns to the page before.
  // An id that names nothing falls back to the first page (resolvedGroup below).
  // `?tab=api-keys` predates API keys moving under Account; keep old links working.
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const legacyApiKeys = searchParams.get('tab') === 'api-keys';
  const activeGroup = (legacyApiKeys ? 'account' : searchParams.get('tab')) || SETTINGS_NAV[0].id;
  const activeSection = legacyApiKeys ? 'api-keys' : normalizeSettingsSection(searchParams.get('section'));
  const find = searchParams.get('find');
  // Below `lg` there is no room for a sidebar: /settings is the list of every page, and a page takes the list's place.
  const navigate = useNavigate();
  const hasSidebar = useMediaQuery('(min-width: 1024px)');
  const showMenu = !hasSidebar && !searchParams.get('tab');
  const [justSaved, setJustSaved] = useState(false);

  // After a search jump, scroll to the matching row and flash it. Panes that
  // load data render their rows late, so poll briefly rather than look once.
  useEffect(() => {
    if (!find || isLoading) return;
    const wanted = find.trim().toLowerCase();
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      const el = Array.from(document.querySelectorAll<HTMLElement>('[data-setting-label]'))
        .find(n => n.dataset.settingLabel?.trim().toLowerCase() === wanted);
      if (el) {
        window.clearInterval(timer);
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        el.classList.add('settings-flash');
        window.setTimeout(() => el.classList.remove('settings-flash'), 2000);
      } else if (tries >= 15) {
        window.clearInterval(timer);
      }
    }, 100);
    return () => window.clearInterval(timer);
    // The key, so choosing the same setting again finds it again.
  }, [find, location.key, isLoading]);

  const visibleGroups = visibleSettingsNav(isAdmin);
  const resolvedGroup = visibleGroups.find(g => g.id === activeGroup) ? activeGroup : (visibleGroups[0]?.id ?? 'general');
  const activeMeta = visibleGroups.find(g => g.id === resolvedGroup) ?? visibleGroups[0];
  const resolvedSection = activeMeta.items?.find(i => i.id === activeSection)?.id ?? activeMeta.items?.[0]?.id ?? null;

  // Seed / re-sync the draft from the query. On first load, and on any later
  // refetch where the draft still matches what we last synced (i.e. no unsaved
  // edits), adopt the fresh server value. If the draft was edited, leave it —
  // the user's in-progress changes win and `isDirty` correctly shows the
  // divergence from the new server state.
  if (settings && settings !== syncedSettings) {
    const draftUntouched =
      syncedSettings === null || JSON.stringify(form) === JSON.stringify(syncedSettings);
    setSyncedSettings(settings);
    setFormInitialized(true);
    if (draftUntouched) setForm(settings);
  }

  // Diffs the draft against the live query, not a hand-kept copy of it — a
  // second `useState` mirroring `settings` was one more place for the two to
  // drift (e.g. if the server ever normalizes a submitted value), and it
  // couldn't drift once removed.
  const isDirty = useMemo(
    () => isAdmin && formInitialized && JSON.stringify(form) !== JSON.stringify(settings ?? {}),
    [isAdmin, formInitialized, form, settings],
  );

  const guard = useLeaveGuard(isDirty, { sameAddressKeeps: true });

  const saveMutation = useMutation({
    mutationFn: updateSettings,
    onSuccess: (data) => {
      queryClient.setQueryData(['settings'], data);
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      // Settings changes affect object naming/enrichment; the library grid keys
      // on ['library-objects'], not ['objects'] (which nothing declares).
      queryClient.invalidateQueries({ queryKey: ['library-objects'] });
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1500);
    },
  });

  function handleSave() {
    if (isViewer) return;
    saveMutation.mutate(form);
  }
  function handleDiscard() {
    if (settings) setForm({ ...settings });
  }
  function openPage(group: string, section?: string, label?: string) {
    setSearchParams({ tab: group, ...(section ? { section } : {}), ...(label ? { find: label } : {}) }, { state: { fromMenu: showMenu } });
  }
  function backToMenu() {
    // Going back finds the list where it was left. Someone who came by a link has no list behind them.
    if ((location.state as { fromMenu?: boolean } | null)?.fromMenu) navigate(-1);
    else navigate('/settings', { replace: true });
  }
  function navigateGroup(id: string) {
    const group = SETTINGS_NAV.find(g => g.id === id);
    if (group?.adminOnly && !isAdmin) return;
    openPage(id);
  }
  function handleSearchSelect(target: SettingsSearchTarget) {
    openPage(target.group, target.section, target.label);
  }
  function navigateSection(id: string) {
    const owningGroup = SETTINGS_NAV.find(g => g.items?.some(i => i.id === id));
    if (!owningGroup || (owningGroup.adminOnly && !isAdmin)) return;
    openPage(owningGroup.id, id);
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-32">
        <RotateCw className="w-5 h-5 animate-spin text-accent-500" />
      </div>
    );
  }

  const showSaveBar = isDirty || justSaved;

  function renderActive() {
    switch (resolvedGroup) {
      case 'general':
        return <GeneralSection isDark={isDark} form={form} setForm={setForm} />;
      case 'library':
        return <LibrarySection isDark={isDark} form={form} setForm={setForm} pane={(resolvedSection ?? 'display') as LibraryPane} />;
      case 'planner':
        return <BestTargetsSection isDark={isDark} cometsRow={isAdmin && !isViewer ? <PlannerCometsRow isDark={isDark} form={form} setForm={setForm} /> : undefined} />;
      case 'updates':
        return <SoftwareUpdateCard isDark={isDark} form={form} setForm={setForm} />;
      case 'account':
        if (resolvedSection === 'api-keys') return <ApiKeySection isDark={isDark} />;
        if (resolvedSection === 'sso') return <SingleSignOnPage isDark={isDark} isAdmin={isAdmin} />;
        return resolvedSection === 'devices'
          ? <ConnectedDevicesSection isDark={isDark} />
          : <UsersSection isDark={isDark} />;
      case 'hardware':
        return (
          <ConnectionSection isDark={isDark} form={form} setForm={setForm} />
        );
      case 'sky':
        if (resolvedSection === 'catalogs') return <CatalogSection isDark={isDark} form={form} setForm={setForm} />;
        return <SkySection isDark={isDark} />;
      case 'integrations':
        return <FeaturesSection isDark={isDark} form={form} setForm={setForm} onOpenApiKeys={() => navigateSection('api-keys')} />;
      case 'sharing':
        return <SharingSection isDark={isDark} />;
      case 'storage':
        if (resolvedSection === 'archive') return <ArchiveSection isDark={isDark} />;
        if (resolvedSection === 'linked') return <LinkedFoldersSection isDark={isDark} />;
        if (resolvedSection === 'cleanup') return <><LibraryCleanupSection isDark={isDark} /><DownloadedDataSection isDark={isDark} /></>;
        if (resolvedSection === 'maintenance') return <NightlyMaintenanceSection isDark={isDark} form={form} setForm={setForm} />;
        if (resolvedSection === 'backups') return <DatabaseBackupsSection isDark={isDark} />;
        return <StorageLocationSection isDark={isDark} />;
      case 'alerts':
        return <AlertsSection isDark={isDark} />;
      case 'plugins':
        return <PluginsSection isDark={isDark} />;
      case 'log':
        return <SystemLogSection isDark={isDark} />;
      case 'danger':
        return (
          <>
            <DebugLoggingSection isDark={isDark} />
            <DangerSection isDark={isDark} />
          </>
        );
      case 'about':
        return <AboutSection isDark={isDark} />;
      default:
        return <GeneralSection isDark={isDark} form={form} setForm={setForm} />;
    }
  }

  return (
    <div className={`-mt-8 ${showSaveBar ? 'pb-24' : ''}`} data-screen-label="Settings">
      {/* One column for the header, sidebar and section content: the page is a
          two-column form, so the heading belongs over it rather than stretched
          across the full frame like the banner it replaces. */}
      <div className="mx-auto max-w-[112.5rem] space-y-6 pt-8 pb-16">
        {(hasSidebar || showMenu) ? (
          <SettingsHeader
            isDark={isDark}
            isAdmin={isAdmin}
          />
        ) : (
          <SettingsPageBar group={activeMeta} sectionId={resolvedSection} isDark={isDark} onBack={backToMenu} />
        )}

        {isViewer && (
          <div className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium ${
            isDark ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' : 'bg-amber-50 text-amber-700 border border-amber-200'
          }`}>
            {t('page.viewOnlyBanner')}
          </div>
        )}

        {showMenu ? (
          <SettingsMenu isDark={isDark} isAdmin={isAdmin} onOpen={openPage} onSearchSelect={handleSearchSelect} />
        ) : (
          <div className="lg:flex lg:items-start lg:gap-10">
            {hasSidebar && (
              <SettingsNav
                activeGroupId={resolvedGroup}
                activeItemId={resolvedSection}
                onNavigateGroup={navigateGroup}
                onNavigateItem={navigateSection}
                onSearchSelect={handleSearchSelect}
                isDark={isDark}
                isAdmin={isAdmin}
              />
            )}
            <div className="min-w-0 flex-1">
              {renderActive()}
            </div>
          </div>
        )}
      </div>

      {guard.asking && (
        <ConfirmModal
          title={t('page.leaveTitle')}
          message={t('page.leaveMessage')}
          confirmLabel={t('page.leave')}
          onCancel={guard.stay}
          onConfirm={guard.leave}
        />
      )}

      {/* Save bar (kept identical in behavior) */}
      <div
        className={`fixed bottom-0 inset-x-0 z-40 border-t backdrop-blur-xl transition-all duration-300 ease-out ${
          showSaveBar ? 'translate-y-0' : 'translate-y-full'
        } ${isDark ? 'bg-slate-900/90 border-slate-800' : 'bg-white/90 border-slate-200 shadow-lg'}`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          {justSaved && !isDirty ? (
            <div className="flex items-center gap-2 text-emerald-500">
              <CheckCircle2 className="w-4 h-4" />
              <span className="text-sm font-medium">{t('page.changesSaved')}</span>
            </div>
          ) : saveMutation.isError ? (
            <span className="text-sm text-red-500">
              {t('page.saveFailed', {
                error: saveMutation.error instanceof Error ? saveMutation.error.message : t('page.unknownError'),
              })}
            </span>
          ) : (
            <div className="flex items-center gap-3">
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-accent-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-accent-500" />
              </span>
              <span className={`text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                {t('page.unsavedChanges')}
              </span>
            </div>
          )}

          <div className="flex items-center gap-3">
            {isDirty && (
              <>
                <button
                  onClick={handleDiscard}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-all duration-150 ${
                    isDark
                      ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                      : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {t('page.discard')}
                </button>
                <button
                  onClick={handleSave}
                  disabled={saveMutation.isPending}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-semibold bg-action text-action-ink hover:bg-action-hover transition-all duration-150 disabled:opacity-50"
                >
                  {saveMutation.isPending && <RotateCw className="w-3.5 h-3.5 animate-spin" />}
                  {t('page.saveChanges')}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
