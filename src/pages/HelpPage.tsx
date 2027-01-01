import { isValidElement, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDown,
  HelpCircle,
  Info,
  Rocket,
  Sparkles,
  Compass,
  Orbit,
  Telescope,
  Download,
  Upload,
  Library,
  Settings,
  AlertTriangle,
  Wifi,
  Usb,
  Server,
  Smartphone,
  Puzzle,
  Plug,
  HardDrive,
  UserCog,
  Link2,
  KeyRound,
  Archive as ArchiveIcon,
  DatabaseBackup,
  Bell,
  ScanSearch,
  Activity,
  Hourglass,
  Gauge,
  Wrench,
  Cpu,
  NotebookPen,
  Printer,
  ScrollText,
  LineChart,
  CalendarRange,
  MoonStar,
  House,
  FolderKanban,
  Wand2,
  SquareStack,
  Share2,
  type LucideIcon,
} from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { useTour } from '../components/tour/TourProvider';
import { WhatsNewForVersion } from '../components/help/WhatsNewForVersion';
import { versionSeries } from '../components/help/whatsNewRegistry';
import { fetchJSON } from '../lib/api/client';
import { HelpHeader } from '../components/help/HelpHeader';
import { HelpSearch } from '../components/help/HelpSearch';
import type { HelpHit } from '../lib/helpSearch';
import settingsTelescopesShot from '../assets/help/getting-started/settings-telescopes.webp';
import addTelescopeModalShot from '../assets/help/getting-started/add-telescope-modal.webp';
import settingsSkyShot from '../assets/help/getting-started/settings-sky.webp';
import syncDropdownShot from '../assets/help/getting-started/sync-dropdown.webp';
import tourLibraryMosaicShot from '../assets/help/tour/library/mosaic.webp';
import wifiHostnameTestShot from '../assets/help/telescopes/wifi-hostname-test.webp';
import usbPathTypedShot from '../assets/help/telescopes/usb-path-typed.webp';
import otherSmbShareShot from '../assets/help/telescopes/other-smb-share.webp';
import backupStatusShot from '../assets/help/shared/backup-status.webp';
import uploadFilesShot from '../assets/help/uploading/upload-files.webp';
import newObservationShot from '../assets/help/uploading/new-observation.webp';
import settingsStorageShot from '../assets/help/settings/storage.webp';
import settingsAdvancedShot from '../assets/help/settings/advanced.webp';
import settingsDevicesShot from '../assets/help/settings/devices.webp';
import settingsAccountTourShot from '../assets/help/settings/account.webp';
import libraryFilterMenuShot from '../assets/help/tour/library/filter-menu.webp';
import librarySessionNotesShot from '../assets/help/tour/library/session-notes.webp';
import libraryObjectActionBarShot from '../assets/help/tour/library/object-action-bar.webp';
import libraryStorageBreakdownShot from '../assets/help/tour/library/storage-breakdown.webp';
import tourObjectsOverviewShot from '../assets/help/tour/objects/overview.webp';
import tourObjectsTonightShot from '../assets/help/tour/objects/tonight.webp';
import tourObjectsCombinedShot from '../assets/help/tour/objects/combined.webp';
import tourObjectsNightsShot from '../assets/help/tour/objects/nights.webp';
import tourObjectsIntegrationShot from '../assets/help/tour/objects/integration.webp';
import tourGalleryOverviewShot from '../assets/help/tour/gallery/overview.webp';
import tourGalleryViewerShot from '../assets/help/tour/gallery/viewer.webp';
import tourGalleryManageShot from '../assets/help/tour/gallery/manage.webp';
import tourGalleryPublishShot from '../assets/help/tour/gallery/publish.webp';
import tourObservationsCalendarShot from '../assets/help/tour/observations/calendar.webp';
import tourObservationsListShot from '../assets/help/tour/observations/list.webp';
import tourObservationsDetailShot from '../assets/help/tour/observations/detail.webp';
import tourObservationsMapShot from '../assets/help/tour/observations/map.webp';
import tourForecastTonightShot from '../assets/help/tour/forecast/tonight.webp';
import tourForecastWeekShot from '../assets/help/tour/forecast/week.webp';
import tourForecastLocationShot from '../assets/help/tour/forecast/location.webp';
import tourForecastSkyShot from '../assets/help/tour/forecast/sky.webp';
import tourForecastReliabilityShot from '../assets/help/tour/forecast/reliability.webp';
import tourForecastClimateShot from '../assets/help/tour/forecast/climate.webp';
import tourPlannerScheduleShot from '../assets/help/tour/planner/schedule.webp';
import tourPlannerCurvesShot from '../assets/help/tour/planner/curves.webp';
import tourPlannerConflictsShot from '../assets/help/tour/planner/conflicts.webp';
import tourPlannerConditionsShot from '../assets/help/tour/planner/conditions.webp';
import tourPlannerPlanMyNightShot from '../assets/help/tour/planner/plan-my-night.webp';
import tourPlannerPlanVsActualShot from '../assets/help/tour/planner/plan-vs-actual.webp';
import tourExploreOverviewShot from '../assets/help/tour/explore/overview.webp';
import tourExploreCategoryShot from '../assets/help/tour/explore/category.webp';
import tourExploreCardShot from '../assets/help/tour/explore/card.webp';
import tourExploreRigShot from '../assets/help/tour/explore/rig.webp';
import tourCatalogsLandingShot from '../assets/help/tour/catalogs/landing.webp';
import tourCatalogsBoardShot from '../assets/help/tour/catalogs/board.webp';
import tourCatalogsPopupShot from '../assets/help/tour/catalogs/popup.webp';
import tourCatalogsProgressShot from '../assets/help/tour/catalogs/progress.webp';
import tourCatalogsInFrameShot from '../assets/help/tour/catalogs/in-frame.webp';
import tourCatalogsMyCatalogShot from '../assets/help/tour/catalogs/my-catalog.webp';
import tourSettingsSearchShot from '../assets/help/tour/settings/search.webp';
import settingsLibraryShot from '../assets/help/settings/library.webp';
import settingsAlertsShot from '../assets/help/settings/alerts.webp';
import settingsAlertEventsShot from '../assets/help/settings/alert-events.webp';
import settingsAlertIphoneShot from '../assets/help/settings/alert-iphone.webp';
import framesListShot from '../assets/help/frames/list.webp';
import framesPreviewShot from '../assets/help/frames/preview.webp';
import framesSelectShot from '../assets/help/frames/select.webp';
import framesAnalyzeShot from '../assets/help/frames/analyze.webp';
import framesExportShot from '../assets/help/frames/export-stacking.webp';
import framesNeedsShot from '../assets/help/frames/calibration-needs.webp';
import integrationCardShot from '../assets/help/integration/card.webp';
import integrationAliasesShot from '../assets/help/integration/filter-aliases.webp';
import integrationRigShot from '../assets/help/integration/rig.webp';
import skyMapSkyShot from '../assets/help/sky-map/sky.webp';
import skyMapUniverseShot from '../assets/help/sky-map/universe.webp';
import skyMapPhoneShot from '../assets/help/sky-map/phone.webp';
import integrationGroupByRigShot from '../assets/help/integration/group-by-rig.webp';
import integrationSnrShot from '../assets/help/integration/snr.webp';
import annotateRingsShot from '../assets/help/annotate/rings.webp';
import annotateDownloadShot from '../assets/help/annotate/download.webp';
import rigSetupHardwareShot from '../assets/help/rig-setup/tab-setup.webp';
import controlSetupStorageShot from '../assets/help/control/setup-storage.webp';
import rigSetupReducerShot from '../assets/help/rig-setup/optical-configs-edit.webp';
import rigSetupNightShot from '../assets/help/rig-setup/night.webp';
import reportsNightShot from '../assets/help/reports/print-night.webp';
import reportsObjectShot from '../assets/help/reports/print-object.webp';
import reportsLogbookShot from '../assets/help/reports/print-logbook.webp';
import reportsStoryShot from '../assets/help/reports/object-story.webp';
import reportsBookShot from '../assets/help/reports/book.webp';
import reportsBookEditorShot from '../assets/help/reports/book-editor.webp';
import mobileMenuShot from '../assets/help/mobile/menu.webp';
import mobileQrShot from '../assets/help/mobile/qr.webp';
import mobileEnterCodeShot from '../assets/help/mobile/enter-code.webp';
import manualImportFolderPickerShot from '../assets/help/manual-import/folder-picker.webp';
import manualImportUncPathShot from '../assets/help/manual-import/unc-path.webp';
import linkedChooseWayShot from '../assets/help/linked-folders/choose-way.webp';
import linkedChooseFolderShot from '../assets/help/linked-folders/choose-folder.webp';
import linkedReviewShot from '../assets/help/linked-folders/review.webp';
import linkedKeepUpdatedShot from '../assets/help/linked-folders/keep-updated.webp';
import linkedSettingsShot from '../assets/help/linked-folders/settings.webp';
import ssoLoginShot from '../assets/help/sso/login.webp';
import ssoSettingsShot from '../assets/help/sso/settings.webp';
import pluginsConsentShot from '../assets/help/plugins/consent.webp';
import homeDashboardShot from '../assets/help/home/dashboard.webp';
import homeEditShot from '../assets/help/home/edit-dashboard.webp';
import projectsListShot from '../assets/help/projects/list.webp';
import projectsDetailShot from '../assets/help/projects/detail.webp';
import projectsBoardShot from '../assets/help/projects/board.webp';
import processDarkroomShot from '../assets/help/process/darkroom.webp';
import processAutoShot from '../assets/help/process/auto-process.webp';
import processStepsShot from '../assets/help/process/steps.webp';
import processSnapshotsShot from '../assets/help/process/snapshots.webp';
import processExportShot from '../assets/help/process/export.webp';
import processToolsShot from '../assets/help/process/processing-tools.webp';
import stackingMenuShot from '../assets/help/stacking/menu.webp';
import stackingModalShot from '../assets/help/stacking/modal.webp';
import sharingSettingsShot from '../assets/help/sharing/settings.webp';
import sharingAlbumShot from '../assets/help/sharing/album-share.webp';
import sharingObjectShot from '../assets/help/sharing/object-share.webp';
import dwarfRunShot from '../assets/help/dwarf/planner-run.webp';
import dwarfControlShot from '../assets/help/dwarf/control.webp';
import albumsOverviewShot from '../assets/help/albums/overview.webp';
import ssoLinkShot from '../assets/help/sso/your-sign-in.webp';
import archiveChooseDiskShot from '../assets/help/archive/choose-disk.webp';
import archiveWhatToCopyShot from '../assets/help/archive/what-to-copy.webp';
import { ProseText } from '../components/ui/HelpBlockText';
import { Select } from '../components/ui/Select';
import { Button } from '../components/ui/Button';
import archiveScheduleShot from '../assets/help/archive/schedule.webp';
import archiveCleanupShot from '../assets/help/archive/cleanup.webp';
import archiveOverviewShot from '../assets/help/archive/overview.webp';
import archiveBrowseShot from '../assets/help/archive/browse.webp';
import archiveRestoreShot from '../assets/help/archive/restore.webp';
import logbookNightShot from '../assets/help/logbook/night-logbook.webp';
import logbookNightsShot from '../assets/help/logbook/nights-marks.webp';
import logbookPageShot from '../assets/help/logbook/logbook-page.webp';
import asiairNightLogShot from '../assets/help/asiair-night/telescope-log.webp';
import asiairNightCapturingShot from '../assets/help/asiair-night/control-capturing.webp';
import asiairNightCenteringShot from '../assets/help/asiair-night/control-centering.webp';
import asiairNightFlipShot from '../assets/help/asiair-night/control-flip.webp';
import rigTrendsPageShot from '../assets/help/rig-trends/trends-page.webp';
import rigTrendsDiagnosisShot from '../assets/help/rig-trends/diagnosis.webp';
import rigTrendsMaintenanceShot from '../assets/help/rig-trends/maintenance.webp';
import rigTrendsNightShot from '../assets/help/rig-trends/night-maintenance.webp';
import asiairNightAlertShot from '../assets/help/asiair-night/alert-choice.webp';
import seasonPageShot from '../assets/help/season/season-page.webp';
import seasonWeatherShot from '../assets/help/season/season-weather.webp';
import seasonObjectsShot from '../assets/help/season/season-objects.webp';
import { TAB_ACTIVE } from '../components/filters/selection';

/**
 * Help: a hero banner, a left rail, and one guide shown at a time.
 *
 * Mirrors the Settings page: the left rail (a horizontal chip strip on mobile)
 * picks which section renders in the content column. Only one guide is visible
 * at once, so there is no long scroll and no anchor jumping.
 */

type TFunc = (key: string, opts?: Record<string, unknown>) => string;

type SectionId =
  | 'what-is-nebulis'
  | 'quick-answers'
  | 'getting-started'
  | 'home'
  | 'tour'
  | 'tour-library'
  | 'tour-objects'
  | 'tour-gallery'
  | 'albums'
  | 'tour-observations'
  | 'tour-forecast'
  | 'darkness'
  | 'tour-planner'
  | 'tour-explore'
  | 'tour-catalogs'
  | 'tour-settings'
  | 'frames'
  | 'integration'
  | 'annotate'
  | 'logbook'
  | 'reports'
  | 'sky-map'
  | 'asiair-night'
  | 'rig-trends'
  | 'season'
  | 'control'
  | 'control-setup'
  | 'telescopes'
  | 'rig-setup'
  | 'custom-smb'
  | 'importing'
  | 'uploading'
  | 'manual-import'
  | 'linked-folders'
  | 'archive'
  | 'backup'
  | 'mobile-devices'
  | 'single-sign-on'
  | 'alerts'
  | 'pixinsight'
  | 'plugins'
  | 'projects'
  | 'process'
  | 'stacking'
  | 'sharing'
  | 'dwarf-plan'
  | 'troubleshooting';

type NavItem = { id: SectionId; labelKey: string; icon?: LucideIcon; indent?: boolean };
type NavGroup = { id: string; headingKey: string; items: NavItem[] };

/** The left rail in collapsible groups. Each group keeps a short, scannable
 *  list; the active guide's group opens on its own. */
const NAV_GROUPS: NavGroup[] = [
  {
    id: 'start',
    headingKey: 'page.startHeading',
    items: [
      { id: 'what-is-nebulis', labelKey: 'nav.whatIsNebulis', icon: Info },
      { id: 'quick-answers', labelKey: 'nav.quickAnswers', icon: HelpCircle },
      { id: 'getting-started', labelKey: 'nav.gettingStarted', icon: Rocket },
      { id: 'home', labelKey: 'nav.home', icon: House },
      { id: 'tour', labelKey: 'nav.tour', icon: Compass },
      { id: 'tour-library', labelKey: 'nav.tourLibrary', indent: true },
      { id: 'tour-objects', labelKey: 'nav.tourObjects', indent: true },
      { id: 'tour-gallery', labelKey: 'nav.tourGallery', indent: true },
      { id: 'tour-observations', labelKey: 'nav.tourObservations', indent: true },
      { id: 'tour-forecast', labelKey: 'nav.tourForecast', indent: true },
      { id: 'tour-planner', labelKey: 'nav.tourPlanner', indent: true },
      { id: 'tour-explore', labelKey: 'nav.tourExplore', indent: true },
      { id: 'tour-catalogs', labelKey: 'nav.tourCatalogs', indent: true },
      { id: 'tour-settings', labelKey: 'nav.tourSettings', indent: true },
    ],
  },
  {
    id: 'pictures',
    headingKey: 'page.picturesHeading',
    items: [
      { id: 'projects', labelKey: 'nav.projects', icon: FolderKanban },
      { id: 'process', labelKey: 'nav.process', icon: Wand2 },
      { id: 'stacking', labelKey: 'nav.stacking', icon: SquareStack },
      { id: 'frames', labelKey: 'nav.frames', icon: Activity },
      { id: 'integration', labelKey: 'nav.integration', icon: Hourglass },
      { id: 'albums', labelKey: 'nav.albums', icon: Library },
      { id: 'sharing', labelKey: 'nav.sharing', icon: Share2 },
      { id: 'annotate', labelKey: 'nav.annotate', icon: ScanSearch },
    ],
  },
  {
    id: 'control',
    headingKey: 'page.controlHeading',
    items: [
      { id: 'control', labelKey: 'nav.control', icon: Gauge },
      { id: 'control-setup', labelKey: 'nav.controlSetup', icon: Wrench },
      { id: 'dwarf-plan', labelKey: 'nav.dwarfPlan', icon: Telescope },
      { id: 'asiair-night', labelKey: 'nav.asiairNight', icon: ScrollText },
      { id: 'rig-trends', labelKey: 'nav.rigTrends', icon: LineChart },
    ],
  },
  {
    id: 'observing',
    headingKey: 'page.observingHeading',
    items: [
      { id: 'darkness', labelKey: 'nav.darkness', icon: MoonStar },
      { id: 'sky-map', labelKey: 'nav.skyMap', icon: Orbit },
      { id: 'logbook', labelKey: 'nav.logbook', icon: NotebookPen },
      { id: 'reports', labelKey: 'nav.reports', icon: Printer },
      { id: 'season', labelKey: 'nav.season', icon: CalendarRange },
    ],
  },
  {
    id: 'connect',
    headingKey: 'page.connectHeading',
    items: [
      { id: 'telescopes', labelKey: 'nav.telescopes', icon: Telescope },
      { id: 'rig-setup', labelKey: 'nav.rigSetup', icon: Cpu },
      { id: 'custom-smb', labelKey: 'nav.customSmb', icon: Server },
      { id: 'importing', labelKey: 'nav.importing', icon: Download },
      { id: 'uploading', labelKey: 'nav.uploading', icon: Upload },
      { id: 'manual-import', labelKey: 'nav.manualImport', icon: HardDrive },
      { id: 'linked-folders', labelKey: 'nav.linkedFolders', icon: Link2 },
      { id: 'archive', labelKey: 'nav.archive', icon: ArchiveIcon },
      { id: 'backup', labelKey: 'nav.backup', icon: DatabaseBackup },
    ],
  },
  {
    id: 'more',
    headingKey: 'page.moreHeading',
    items: [
      { id: 'mobile-devices', labelKey: 'nav.mobileDevices', icon: Smartphone },
      { id: 'single-sign-on', labelKey: 'nav.sso', icon: KeyRound },
      { id: 'alerts', labelKey: 'nav.alerts', icon: Bell },
      { id: 'pixinsight', labelKey: 'nav.pixinsight', icon: Puzzle },
      { id: 'plugins', labelKey: 'nav.plugins', icon: Plug },
      { id: 'troubleshooting', labelKey: 'nav.troubleshooting', icon: AlertTriangle },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap(group => group.items);

/** The smallest element of the open guide that holds a passage the search found. */
function elementHolding(root: HTMLElement, text: string): Element | null {
  const start = text.slice(0, 60);
  const flat = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ');
  let found: Element | null = null;
  for (const el of root.querySelectorAll('p, li, dd, dt, h2, h3, h4, div')) {
    if (flat(el).includes(start) && (!found || found.contains(el))) found = el;
  }
  return found;
}

export function HelpPage() {
  const { t } = useTranslation('help');
  const { isDark } = useTheme();
  // The open guide lives in the URL (?section=) so links, reloads and the Back button all work.
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('section');
  const activeId: SectionId = ALL_NAV_ITEMS.find(n => n.id === requested)?.id ?? 'what-is-nebulis';
  const activeGroupId = NAV_GROUPS.find(group => group.items.some(n => n.id === activeId))?.id ?? NAV_GROUPS[0].id;
  // The active guide's group opens on its own. A header click can open another or close it,
  // and that choice resets the moment another guide opens.
  const [openGroupChoice, setOpenGroupChoice] = useState<{ activeId: SectionId; groupId: string | null } | null>(null);
  const openGroupId = openGroupChoice?.activeId === activeId ? openGroupChoice.groupId : activeGroupId;
  function toggleGroup(groupId: string) {
    setOpenGroupChoice({ activeId, groupId: openGroupId === groupId ? null : groupId });
  }
  const bodyRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const { start: startTour } = useTour();
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  // Same key as Layout, which has already asked.
  const { data: appVersion } = useQuery({
    queryKey: ['app-version'],
    queryFn: () => fetchJSON<{ version: string }>('/meta/version'),
    staleTime: 60 * 60 * 1000,
    select: info => info.version,
  });

  function select(id: SectionId) {
    setSearchParams({ section: id });
  }

  const guideTitles = useMemo(
    () => Object.fromEntries(ALL_NAV_ITEMS.map(n => [n.id, t(n.labelKey)])) as Record<SectionId, string>,
    [t],
  );
  // The passage a search result points at, scrolled to once its guide is on the page.
  const passageRef = useRef<string | null>(null);
  function showPassage() {
    const text = passageRef.current;
    passageRef.current = null;
    if (text && guideRef.current) elementHolding(guideRef.current, text)?.scrollIntoView({ block: 'center' });
  }
  function openHit(hit: HelpHit) {
    passageRef.current = hit.text;
    if (hit.guide === activeId) showPassage();
    else select(hit.guide);
  }

  // Long guides leave the page scrolled mid-way; bring a newly picked guide's top back into view.
  // Only when it is above the viewport, so a click near the top doesn't jump the page, and not on first load.
  const shownBefore = useRef(false);
  useEffect(() => {
    if (!shownBefore.current) { shownBefore.current = true; return; }
    if (passageRef.current) { showPassage(); return; }
    const el = bodyRef.current;
    if (el && el.getBoundingClientRect().top < (document.querySelector('.app-nav')?.getBoundingClientRect().height ?? 64)) el.scrollIntoView({ block: 'start' });
  }, [activeId]);

  return (
    <div className="space-y-8" data-screen-label="Help">
      <HelpHeader isDark={isDark} onStartTour={startTour} />
      <HelpSearch isDark={isDark} titles={guideTitles} onSelect={openHit} />

      {/* ── Mobile section picker ─────────────────────────────────── */}
      <div className={`lg:hidden sticky top-(--nav-h) z-30 -mx-4 sm:-mx-6 px-4 sm:px-6 py-2 border-b ${
        isDark ? 'bg-slate-950/85 backdrop-blur-xl border-slate-800' : 'bg-slate-50/85 backdrop-blur-xl border-slate-200'
      }`}>
        <Select
          aria-label={t('page.chooseGuide')}
          value={activeId}
          onChange={event => select(event.target.value as SectionId)}
        >
          {NAV_GROUPS.map(group => (
            <optgroup key={group.id} label={t(group.headingKey)}>
              {group.items.map(item => (
                <option key={item.id} value={item.id}>{t(item.labelKey)}</option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>

      {/* ── Body: left rail anchored under the title, wider reading card ── */}
      <div ref={bodyRef} className="lg:flex lg:gap-10 lg:items-start">
        {/* The rail is as tall as the guide list, which is taller than a laptop screen,
            so it scrolls inside its own box (hidden scrollbar, and overscroll-contain
            so reaching the end doesn't hand the wheel to the page). */}
        <nav aria-label={t('page.navLabel')} className="hidden lg:block sticky top-[calc(var(--nav-h)+2rem)] w-60 shrink-0 max-h-[calc(100dvh-7rem-var(--safe-top))] overflow-y-auto overscroll-contain thin-scrollbar">
          <ul className="space-y-1">
            {NAV_GROUPS.map((group, index) => {
              const open = openGroupId === group.id;
              const isActiveGroup = group.id === activeGroupId;
              const topItems = group.items.filter(n => !n.indent);
              const children = group.items.filter(n => n.indent);
              const tourOpen = activeId === 'tour' || activeId.startsWith('tour-');
              return (
                <li key={group.id} className={index > 0 ? `border-t pt-2.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}` : undefined}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.id)}
                    aria-expanded={open}
                    aria-controls={`help-nav-${group.id}`}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[0.6875rem] font-semibold uppercase tracking-[0.08em] transition-colors ${
                      isActiveGroup
                        ? isDark ? 'text-slate-300 hover:bg-slate-900' : 'text-slate-700 hover:bg-slate-100'
                        : isDark ? 'text-slate-500 hover:bg-slate-900 hover:text-slate-300' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
                    }`}
                  >
                    <span>{t(group.headingKey)}</span>
                    <span className="flex items-center gap-1.5">
                      <span className={`tabular-nums font-medium ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{topItems.length}</span>
                      <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
                    </span>
                  </button>
                  {open && (
                    <ul id={`help-nav-${group.id}`} className="mt-0.5 space-y-0.5">
                      {topItems.map(n => {
                        const Icon = n.icon;
                        const isActive = n.id === activeId;
                        const isTour = n.id === 'tour';
                        return (
                          <li key={n.id}>
                            <button
                              type="button"
                              onClick={() => select(n.id)}
                              aria-current={isActive ? 'page' : undefined}
                              className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[0.8125rem] font-medium transition-colors ${
                                isActive
                                  ? 'bg-slate-800 text-accent-400'
                                  : isDark ? 'text-slate-400 hover:bg-slate-900 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
                              }`}
                            >
                              {Icon && <Icon className="w-4 h-4 shrink-0" />}
                              {t(n.labelKey)}
                            </button>
                            {isTour && tourOpen && (
                              <ul className={`mt-0.5 ml-[1.125rem] space-y-0.5 border-l pl-3.5 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                                {children.map(c => {
                                  const childActive = c.id === activeId;
                                  return (
                                    <li key={c.id}>
                                      <button
                                        type="button"
                                        onClick={() => select(c.id)}
                                        aria-current={childActive ? 'page' : undefined}
                                        className={`block w-full rounded-lg px-2.5 py-1.5 text-left text-[0.8125rem] font-medium transition-colors ${
                                          childActive
                                            ? isDark ? 'text-accent-400' : 'text-accent-700'
                                            : isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-500 hover:text-slate-800'
                                        }`}
                                      >
                                        {t(c.labelKey)}
                                      </button>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </nav>

        <div ref={guideRef} className="@container min-w-0 flex-1">{renderSection(activeId, isDark, select, t)}</div>

        <HelpRail isDark={isDark} activeId={activeId} onSelect={select} onStartTour={startTour} version={appVersion} onWhatsNew={() => setWhatsNewOpen(true)} t={t} />
      </div>
      {appVersion && <WhatsNewForVersion version={appVersion} isOpen={whatsNewOpen} onClose={() => setWhatsNewOpen(false)} />}
    </div>
  );
}

/** Right-hand rail on very wide displays: popular guides, then a way back into
 *  the tour. The left rail is the full index; this is the short list for
 *  someone who has already scrolled into a guide and no longer sees the header. */
function HelpRail({
  isDark,
  activeId,
  onSelect,
  onStartTour,
  version,
  onWhatsNew,
  t,
}: {
  isDark: boolean;
  activeId: SectionId;
  onSelect: (id: SectionId) => void;
  onStartTour: () => void;
  /** The running version, or undefined until the server has said. */
  version: string | undefined;
  onWhatsNew: () => void;
  t: TFunc;
}) {
  const popular = ['home', 'getting-started', 'projects', 'process', 'troubleshooting']
    .map(id => ALL_NAV_ITEMS.find(n => n.id === id))
    .filter((n): n is NonNullable<typeof n> => Boolean(n));

  return (
    <aside className="hidden w-56 shrink-0 xl:block">
      <div className="sticky top-[calc(var(--nav-h)+2rem)] space-y-4">
        <section className={`rounded-2xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
          <h2 className={`text-xs font-semibold ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
            {t('rail.popular')}
          </h2>
          <ul className="mt-2 space-y-0.5">
            {popular.map(({ id, labelKey, icon: Icon }) => {
              const isActive = activeId === id;
              return (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => onSelect(id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[0.8125rem] transition-colors ${
                      isActive
                        ? 'bg-slate-800 text-accent-400'
                        : isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                    }`}
                  >
                    {Icon && <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />}
                    <span className="leading-snug">{t(labelKey)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <section className={`rounded-2xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
          <h2 className={`text-xs font-semibold ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
            {t('rail.needHelp')}
          </h2>
          <p className={`mt-1.5 text-[0.8125rem] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            {t('rail.needHelpBody')}
          </p>
          <Button
            type="button"
            onClick={onStartTour}
            className="mt-3 w-full"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden />
            {t('page.startTour')}
          </Button>
          {version && (
            <button
              type="button"
              onClick={onWhatsNew}
              className={`mt-2 flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[0.8125rem] transition-colors ${
                isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              }`}
            >
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="leading-snug">{t('rail.whatsNew', { version: versionSeries(version) })}</span>
            </button>
          )}
        </section>
      </div>
    </aside>
  );
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Section bodies                                                               */
/* ────────────────────────────────────────────────────────────────────────── */

/** Issuer URL shapes are literal text, so they stay out of the translation files. */
const SSO_PROVIDERS = [
  { name: 'Authentik', issuer: 'https://auth.example.com/application/o/<slug>/', noteKey: 'sso.authentikNote' },
  { name: 'Authelia', issuer: 'https://auth.example.com', noteKey: 'sso.autheliaNote' },
  { name: 'Keycloak', issuer: 'https://kc.example.com/realms/<realm>', noteKey: 'sso.keycloakNote' },
  { name: 'Pocket ID', issuer: 'https://id.example.com', noteKey: 'sso.pocketIdNote' },
  { name: 'Google', issuer: 'https://accounts.google.com', noteKey: 'sso.googleNote' },
];

/** Paths are literal text, so they stay out of the translation files. */
const DATA_FOLDERS = [
  { system: 'macOS', path: '~/Library/Application Support/Nebulis' },
  { system: 'Windows', path: 'C:\\ProgramData\\Nebulis\\data' },
  { system: 'Docker', path: '/app/data' },
];

function renderSection(id: SectionId, isDark: boolean, navigate: (id: SectionId) => void, t: TFunc): ReactNode {
  switch (id) {
    case 'what-is-nebulis':
      return <WhatIsNebulis isDark={isDark} navigate={navigate} t={t} />;

    case 'quick-answers':
      return <QuickAnswers isDark={isDark} t={t} />;

    case 'getting-started':
      return (
        <GuideCard icon={Rocket} title={t('gettingStarted.title')} lead={t('gettingStarted.lead')} isDark={isDark}>
          <Steps
            isDark={isDark}
            steps={[
              {
                title: t('gettingStarted.step1Title'),
                body: t('gettingStarted.step1Body'),
                extra: (
                  <ScreenshotPair>
                    <Screenshot src={settingsTelescopesShot} alt={t('gettingStarted.step1AltA')} caption={t('gettingStarted.captionSettingsTelescopes')} isDark={isDark} />
                    <Screenshot src={addTelescopeModalShot} alt={t('gettingStarted.step1AltB')} caption={t('gettingStarted.captionAddSmartTelescope')} isDark={isDark} />
                  </ScreenshotPair>
                ),
              },
              {
                title: t('gettingStarted.step2Title'),
                body: t('gettingStarted.step2Body'),
                extra: (
                  <Screenshot src={settingsSkyShot} alt={t('gettingStarted.step2Alt')} caption={t('gettingStarted.captionSettingsSky')} isDark={isDark} width="max-w-2xl @min-[66rem]:max-w-none" />
                ),
              },
              {
                title: t('gettingStarted.step3Title'),
                body: t('gettingStarted.step3Body'),
                extra: (
                  <Screenshot src={syncDropdownShot} alt={t('gettingStarted.step3Alt')} caption={t('gettingStarted.captionTopBarTelescopes')} isDark={isDark} width="max-w-sm @min-[66rem]:max-w-none" />
                ),
              },
            ]}
          />
        </GuideCard>
      );

    case 'home':
      return (
        <GuideCard icon={House} title={t('home.title')} lead={t('home.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('home', 2, t, [homeDashboardShot, homeEditShot])} />
          <Note isDark={isDark}>{t('home.note')}</Note>
        </GuideCard>
      );

    case 'projects':
      return (
        <GuideCard icon={FolderKanban} title={t('projects.title')} lead={t('projects.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('projects', 3, t, [projectsListShot, projectsDetailShot, projectsBoardShot])} />
          <Note isDark={isDark}>{t('projects.note')}</Note>
        </GuideCard>
      );

    case 'process':
      return (
        <GuideCard icon={Wand2} title={t('process.title')} lead={t('process.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('process', 5, t, [processDarkroomShot, processAutoShot, processStepsShot, processSnapshotsShot, processExportShot])} />
          <Note isDark={isDark}>{t('process.note')}</Note>
          <Screenshot src={processToolsShot} alt={t('process.toolsAlt')} caption={t('process.toolsCaption')} isDark={isDark} />
        </GuideCard>
      );

    case 'stacking':
      return (
        <GuideCard icon={SquareStack} title={t('stacking.title')} lead={t('stacking.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('stacking', 2, t, [stackingMenuShot, stackingModalShot])} />
          <Note isDark={isDark}>{t('stacking.note')}</Note>
        </GuideCard>
      );

    case 'sharing':
      return (
        <GuideCard icon={Share2} title={t('sharing.title')} lead={t('sharing.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('sharing', 3, t, [sharingSettingsShot, sharingAlbumShot, sharingObjectShot])} />
          <Note isDark={isDark}>{t('sharing.note')}</Note>
        </GuideCard>
      );


    case 'dwarf-plan':
      return (
        <GuideCard icon={Telescope} title={t('dwarfPlan.title')} lead={t('dwarfPlan.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('dwarfPlan', 2, t, [dwarfRunShot, dwarfControlShot])} />
        </GuideCard>
      );

    case 'tour':
      return (
        <GuideCard icon={Compass} title={t('tour.title')} lead={t('tour.lead')} isDark={isDark}>
          <p className={`text-[0.9375rem] leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {t('tour.body')}
          </p>
        </GuideCard>
      );

    case 'tour-library':
      return (
        <GuideCard icon={Library} title={t('tourLibrary.title')} lead={t('tourLibrary.lead')} isDark={isDark}>
          <TourSteps
            isDark={isDark}
            steps={[
              {
                title: t('tourLibrary.step1Title'),
                body: t('tourLibrary.step1Body'),
                img: libraryFilterMenuShot,
                alt: t('tourLibrary.step1Alt'),
                caption: t('tourLibrary.step1Caption'),
              },
              {
                title: t('tourLibrary.step2Title'),
                body: t('tourLibrary.step2Body'),
                img: tourLibraryMosaicShot,
                alt: t('tourLibrary.step2Alt'),
                caption: t('tourLibrary.step2Caption'),
              },
              {
                title: t('tourLibrary.step3Title'),
                body: t('tourLibrary.step3Body'),
                img: librarySessionNotesShot,
                alt: t('tourLibrary.step3Alt'),
                caption: t('tourLibrary.step3Caption'),
              },
              {
                title: t('tourLibrary.step4Title'),
                body: t('tourLibrary.step4Body'),
                img: libraryObjectActionBarShot,
                alt: t('tourLibrary.step4Alt'),
                caption: t('tourLibrary.step4Caption'),
              },
              {
                title: t('tourLibrary.step5Title'),
                body: t('tourLibrary.step5Body'),
                img: libraryStorageBreakdownShot,
                alt: t('tourLibrary.step5Alt'),
                caption: t('tourLibrary.step5Caption'),
              },
            ]}
          />
        </GuideCard>
      );

    case 'tour-objects':
      return (
        <GuideCard icon={Library} title={t('tourObjects.title')} lead={t('tourObjects.lead')} isDark={isDark}>
          <TourSteps
            isDark={isDark}
            steps={[
              {
                title: t('tourObjects.step1Title'),
                body: t('tourObjects.step1Body'),
                img: tourObjectsOverviewShot,
                alt: t('tourObjects.step1Alt'),
                caption: t('tourObjects.step1Caption'),
              },
              {
                title: t('tourObjects.step2Title'),
                body: t('tourObjects.step2Body'),
                img: tourObjectsTonightShot,
                alt: t('tourObjects.step2Alt'),
                caption: t('tourObjects.step2Caption'),
              },
              {
                title: t('tourObjects.step3Title'),
                body: t('tourObjects.step3Body'),
                img: tourObjectsCombinedShot,
                alt: t('tourObjects.step3Alt'),
                caption: t('tourObjects.step3Caption'),
              },
              {
                title: t('tourObjects.step4Title'),
                body: t('tourObjects.step4Body'),
                img: tourObjectsNightsShot,
                alt: t('tourObjects.step4Alt'),
                caption: t('tourObjects.step4Caption'),
              },
              {
                title: t('tourObjects.step5Title'),
                body: t('tourObjects.step5Body'),
                img: tourObjectsIntegrationShot,
                alt: t('tourObjects.step5Alt'),
                caption: t('tourObjects.step5Caption'),
              },
              {
                title: t('tourObjects.step6Title'),
                body: t('tourObjects.step6Body'),
                img: librarySessionNotesShot,
                alt: t('tourObjects.step6Alt'),
                caption: t('tourObjects.step6Caption'),
              },
            ]}
          />
          <Note isDark={isDark}>
            {t('tourObjects.note')}
          </Note>
        </GuideCard>
      );

    case 'tour-gallery':
      return (
        <GuideCard icon={Library} title={t('tourGallery.title')} lead={t('tourGallery.lead')} isDark={isDark}>
          <TourSteps
            isDark={isDark}
            steps={[
              {
                title: t('tourGallery.step1Title'),
                body: t('tourGallery.step1Body'),
                img: tourGalleryOverviewShot,
                alt: t('tourGallery.step1Alt'),
                caption: t('tourGallery.step1Caption'),
              },
              {
                title: t('tourGallery.step2Title'),
                body: t('tourGallery.step2Body'),
                img: tourGalleryViewerShot,
                alt: t('tourGallery.step2Alt'),
                caption: t('tourGallery.step2Caption'),
              },
              {
                title: t('tourGallery.step3Title'),
                body: t('tourGallery.step3Body'),
                img: tourGalleryManageShot,
                alt: t('tourGallery.step3Alt'),
                caption: t('tourGallery.step3Caption'),
              },
              {
                title: t('tourGallery.step4Title'),
                body: t('tourGallery.step4Body'),
                alt: t('tourGallery.step4Alt'),
                caption: t('tourGallery.step4Caption'),
              },
              {
                title: t('tourGallery.step5Title'),
                body: t('tourGallery.step5Body'),
                img: tourGalleryPublishShot,
                alt: t('tourGallery.step5Alt'),
                caption: t('tourGallery.step5Caption'),
              },
            ]}
          />
          <Note isDark={isDark}>
            {t('tourGallery.note')}
          </Note>
        </GuideCard>
      );

    case 'tour-observations':
      return (
        <GuideCard icon={Library} title={t('tourObservations.title')} lead={t('tourObservations.lead')} isDark={isDark}>
          <TourSteps
            isDark={isDark}
            steps={[
              {
                title: t('tourObservations.step1Title'),
                body: t('tourObservations.step1Body'),
                img: tourObservationsCalendarShot,
                alt: t('tourObservations.step1Alt'),
                caption: t('tourObservations.step1Caption'),
              },
              {
                title: t('tourObservations.step2Title'),
                body: t('tourObservations.step2Body'),
                img: tourObservationsListShot,
                alt: t('tourObservations.step2Alt'),
                caption: t('tourObservations.step2Caption'),
              },
              {
                title: t('tourObservations.step3Title'),
                body: t('tourObservations.step3Body'),
                img: tourObservationsDetailShot,
                alt: t('tourObservations.step3Alt'),
                caption: t('tourObservations.step3Caption'),
              },
              {
                title: t('tourObservations.step4Title'),
                body: t('tourObservations.step4Body'),
                img: tourObservationsMapShot,
                alt: t('tourObservations.step4Alt'),
                caption: t('tourObservations.step4Caption'),
              },
            ]}
          />
          <Note isDark={isDark}>
            {t('tourObservations.note')}
          </Note>
        </GuideCard>
      );

    case 'darkness':
      return (
        <GuideCard icon={MoonStar} title={t('darkness.title')} lead={t('darkness.lead')} isDark={isDark}>
          <p className="mb-6 text-[0.9375rem] leading-relaxed">{t('darkness.windowText')}</p>
          <Terms
            isDark={isDark}
            label={t('darkness.levelsLabel')}
            items={['full', 'nautical', 'bright', 'brighter'].map(k => ({ t: t(`darkness.${k}Name`), d: t(`darkness.${k}Body`) }))}
          />
          <Terms
            isDark={isDark}
            label={t('darkness.notLabel')}
            items={['clouds', 'moon', 'lights', 'twilight'].map(k => ({ t: t(`darkness.${k}Name`), d: t(`darkness.${k}Body`) }))}
          />
          <Steps
            isDark={isDark}
            steps={[1, 2, 3].map(n => ({
              title: t(`darkness.step${n}Title`),
              body: <Trans i18nKey={`darkness.step${n}Body`} ns="help" components={{ 1: <strong /> }} />,
            }))}
          />
          <Terms
            isDark={isDark}
            label={t('darkness.noneLabel')}
            items={[
              { t: t('common:nightVerdict.noDarkness'), d: t('darkness.noneTwilightBody') },
              { t: t('common:nightVerdict.sunUp'), d: t('darkness.noneSunBody') },
              { t: t('common:nightVerdict.noWindowSettings'), d: t('darkness.noneSettingsBody') },
            ]}
          />
          <Note isDark={isDark}>{t('darkness.note')}</Note>
        </GuideCard>
      );

    case 'tour-forecast':
      return (
        <GuideCard icon={Library} title={t('tourForecast.title')} lead={t('tourForecast.lead')} isDark={isDark}>
          <TourSteps
            isDark={isDark}
            steps={[
              {
                title: t('tourForecast.step1Title'),
                body: t('tourForecast.step1Body'),
                img: tourForecastTonightShot,
                alt: t('tourForecast.step1Alt'),
                caption: t('tourForecast.step1Caption'),
              },
              {
                title: t('tourForecast.step2Title'),
                body: t('tourForecast.step2Body'),
                img: tourForecastWeekShot,
                alt: t('tourForecast.step2Alt'),
                caption: t('tourForecast.step2Caption'),
              },
              {
                title: t('tourForecast.step3Title'),
                body: t('tourForecast.step3Body'),
                img: tourForecastLocationShot,
                alt: t('tourForecast.step3Alt'),
                caption: t('tourForecast.step3Caption'),
              },
              {
                title: t('tourForecast.step4Title'),
                body: t('tourForecast.step4Body'),
                img: tourForecastSkyShot,
                alt: t('tourForecast.step4Alt'),
                caption: t('tourForecast.step4Caption'),
              },
              {
                title: t('tourForecast.step5Title'),
                body: t('tourForecast.step5Body'),
                img: tourForecastReliabilityShot,
                alt: t('tourForecast.step5Alt'),
                caption: t('tourForecast.step5Caption'),
              },
              {
                title: t('tourForecast.step6Title'),
                body: t('tourForecast.step6Body'),
                img: tourForecastClimateShot,
                alt: t('tourForecast.step6Alt'),
                caption: t('tourForecast.step6Caption'),
              },
            ]}
          />
          <Note isDark={isDark}>
            {t('tourForecast.note')}
          </Note>
        </GuideCard>
      );

    case 'tour-planner':
      return (
        <GuideCard icon={Library} title={t('tourPlanner.title')} lead={t('tourPlanner.lead')} isDark={isDark}>
          <TourSteps
            isDark={isDark}
            steps={[
              {
                title: t('tourPlanner.step1Title'),
                body: t('tourPlanner.step1Body'),
                img: tourPlannerScheduleShot,
                alt: t('tourPlanner.step1Alt'),
                caption: t('tourPlanner.step1Caption'),
              },
              {
                title: t('tourPlanner.step2Title'),
                body: t('tourPlanner.step2Body'),
                img: tourPlannerCurvesShot,
                alt: t('tourPlanner.step2Alt'),
                caption: t('tourPlanner.step2Caption'),
              },
              {
                title: t('tourPlanner.step3Title'),
                body: t('tourPlanner.step3Body'),
                img: tourPlannerConflictsShot,
                alt: t('tourPlanner.step3Alt'),
                caption: t('tourPlanner.step3Caption'),
              },
              {
                title: t('tourPlanner.step4Title'),
                body: t('tourPlanner.step4Body'),
                img: tourPlannerConditionsShot,
                alt: t('tourPlanner.step4Alt'),
                caption: t('tourPlanner.step4Caption'),
              },
              ...[5, 6].map(n => ({
                title: t(`tourPlanner.step${n}Title`),
                body: t(`tourPlanner.step${n}Body`),
                img: n === 5 ? tourPlannerPlanMyNightShot : tourPlannerPlanVsActualShot,
                alt: t(`tourPlanner.step${n}Alt`),
                caption: t(`tourPlanner.step${n}Caption`),
              })),
            ]}
          />
          <div className="mt-8">
            <p className={`px-1 pb-3 text-[0.9375rem] leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              {t('tourPlanner.rankingIntro')}
            </p>
            <Terms
              isDark={isDark}
              label={t('tourPlanner.rankingLabel')}
              items={[
                { t: t('tourPlanner.rankOutTerm'), d: t('tourPlanner.rankOutBody') },
                { t: t('tourPlanner.rankNightTerm'), d: t('tourPlanner.rankNightBody') },
                { t: t('tourPlanner.rankFitTerm'), d: t('tourPlanner.rankFitBody') },
                { t: t('tourPlanner.rankWorthTerm'), d: t('tourPlanner.rankWorthBody') },
              ]}
            />
            <p className={`px-1 pb-2 text-[0.625rem] font-semibold ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {t('tourPlanner.moonLabel')}
            </p>
            <p className={`px-1 text-[0.9375rem] leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
              {t('tourPlanner.moonBody')}
            </p>
          </div>
          <Note isDark={isDark}>
            {t('tourPlanner.note')}
          </Note>
        </GuideCard>
      );

    case 'tour-catalogs':
      return (
        <GuideCard icon={Library} title={t('tourCatalogs.title')} lead={t('tourCatalogs.lead')} isDark={isDark}>
          <TourSteps
            isDark={isDark}
            steps={[
              {
                title: t('tourCatalogs.step1Title'),
                body: t('tourCatalogs.step1Body'),
                img: tourCatalogsLandingShot,
                alt: t('tourCatalogs.step1Alt'),
                caption: t('tourCatalogs.step1Caption'),
              },
              {
                title: t('tourCatalogs.step2Title'),
                body: t('tourCatalogs.step2Body'),
                img: tourCatalogsBoardShot,
                alt: t('tourCatalogs.step2Alt'),
                caption: t('tourCatalogs.step2Caption'),
              },
              {
                title: t('tourCatalogs.step3Title'),
                body: t('tourCatalogs.step3Body'),
                img: tourCatalogsPopupShot,
                alt: t('tourCatalogs.step3Alt'),
                caption: t('tourCatalogs.step3Caption'),
              },
              {
                title: t('tourCatalogs.step4Title'),
                body: t('tourCatalogs.step4Body'),
                img: tourCatalogsProgressShot,
                alt: t('tourCatalogs.step4Alt'),
                caption: t('tourCatalogs.step4Caption'),
              },
              ...[5, 6].map(n => ({
                title: t(`tourCatalogs.step${n}Title`),
                body: t(`tourCatalogs.step${n}Body`),
                img: n === 5 ? tourCatalogsInFrameShot : tourCatalogsMyCatalogShot,
                alt: t(`tourCatalogs.step${n}Alt`),
                caption: t(`tourCatalogs.step${n}Caption`),
              })),
            ]}
          />
          <Note isDark={isDark}>
            {t('tourCatalogs.note')}
          </Note>
        </GuideCard>
      );

    case 'tour-settings':
      return (
        <GuideCard icon={Settings} title={t('tourSettings.title')} lead={t('tourSettings.lead')} isDark={isDark}>
          <TourSteps
            isDark={isDark}
            steps={[
              {
                title: t('tourSettings.step1Title'),
                body: t('tourSettings.step1Body'),
                img: tourSettingsSearchShot,
                alt: t('tourSettings.step1Alt'),
                caption: t('tourSettings.step1Caption'),
              },
              {
                title: t('tourSettings.step2Title'),
                body: t('tourSettings.step2Body'),
                img: settingsAccountTourShot,
                alt: t('tourSettings.step2Alt'),
                caption: t('tourSettings.step2Caption'),
              },
              {
                title: t('tourSettings.step3Title'),
                body: t('tourSettings.step3Body'),
                img: settingsTelescopesShot,
                alt: t('tourSettings.step3Alt'),
                caption: t('tourSettings.step3Caption'),
              },
              {
                title: t('tourSettings.step4Title'),
                body: t('tourSettings.step4Body'),
                img: settingsSkyShot,
                alt: t('tourSettings.step4Alt'),
                caption: t('tourSettings.step4Caption'),
              },
              {
                title: t('tourSettings.step5Title'),
                body: t('tourSettings.step5Body'),
                img: settingsStorageShot,
                alt: t('tourSettings.step5Alt'),
                caption: t('tourSettings.step5Caption'),
              },
              {
                title: t('tourSettings.step6Title'),
                body: t('tourSettings.step6Body'),
                img: settingsDevicesShot,
                alt: t('tourSettings.step6Alt'),
                caption: t('tourSettings.step6Caption'),
              },
              {
                title: t('tourSettings.step7Title'),
                body: t('tourSettings.step7Body'),
                img: settingsAdvancedShot,
                alt: t('tourSettings.step7Alt'),
                caption: t('tourSettings.step7Caption'),
              },
              ...[8, 9].map(n => ({
                title: t(`tourSettings.step${n}Title`),
                body: t(`tourSettings.step${n}Body`),
                img: n === 8 ? settingsLibraryShot : settingsAlertsShot,
                alt: t(`tourSettings.step${n}Alt`),
                caption: t(`tourSettings.step${n}Caption`),
              })),
            ]}
          />
          <Note isDark={isDark}>
            {t('tourSettings.note')}
          </Note>
        </GuideCard>
      );

    case 'tour-explore':
      return (
        <GuideCard icon={Compass} title={t('tourExplore.title')} lead={t('tourExplore.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('tourExplore', 4, t, [tourExploreOverviewShot, tourExploreCategoryShot, tourExploreCardShot, tourExploreRigShot])} />
          <Note isDark={isDark}>{t('tourExplore.note')}</Note>
        </GuideCard>
      );

    case 'frames':
      return (
        <GuideCard icon={Activity} title={t('frames.title')} lead={t('frames.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('frames', 6, t, [framesListShot, framesPreviewShot, framesSelectShot, framesAnalyzeShot, framesExportShot, framesNeedsShot])} />
          <Note isDark={isDark}>{t('frames.note')}</Note>
        </GuideCard>
      );

    case 'integration':
      return (
        <GuideCard icon={Hourglass} title={t('integration.title')} lead={t('integration.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('integration', 5, t, [integrationCardShot, integrationAliasesShot, integrationRigShot, integrationGroupByRigShot, integrationSnrShot])} />
        </GuideCard>
      );

    case 'annotate':
      return (
        <GuideCard icon={ScanSearch} title={t('annotate.title')} lead={t('annotate.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('annotate', 4, t, [annotateRingsShot, undefined, settingsLibraryShot, annotateDownloadShot])} />
          <Note isDark={isDark}>{t('annotate.note')}</Note>
        </GuideCard>
      );

    case 'sky-map':
      return (
        <GuideCard icon={Orbit} title={t('skyMap.title')} lead={t('skyMap.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('skyMap', 3, t, [skyMapSkyShot, skyMapUniverseShot, skyMapPhoneShot])} />
          <Note isDark={isDark}>{t('skyMap.note')}</Note>
        </GuideCard>
      );

    case 'albums':
      return (
        <GuideCard icon={Library} title={t('albums.title')} lead={t('albums.lead')} isDark={isDark}>
          <Screenshot src={albumsOverviewShot} alt={t('albums.shotAlt')} caption={t('albums.shotCaption')} isDark={isDark} width="max-w-2xl" />
          <Note isDark={isDark}>{t('albums.add')}</Note>
          <Note isDark={isDark}>{t('albums.share')}</Note>
        </GuideCard>
      );

    case 'logbook':
      return (
        <GuideCard icon={NotebookPen} title={t('logbook.title')} lead={t('logbook.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('logbook', 3, t, [logbookNightShot, logbookNightsShot, logbookPageShot])} />
        </GuideCard>
      );

    case 'reports':
      return (
        <GuideCard icon={Printer} title={t('reports.title')} lead={t('reports.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('reports', 6, t, [reportsNightShot, reportsObjectShot, reportsLogbookShot, reportsStoryShot, reportsBookShot, reportsBookEditorShot])} />
        </GuideCard>
      );

    case 'asiair-night':
      return (
        <GuideCard icon={ScrollText} title={t('asiairNight.title')} lead={t('asiairNight.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('asiairNight', 5, t, [asiairNightLogShot, asiairNightCapturingShot, asiairNightCenteringShot, asiairNightFlipShot, asiairNightAlertShot])} />
        </GuideCard>
      );

    case 'rig-trends':
      return (
        <GuideCard icon={LineChart} title={t('rigTrends.title')} lead={t('rigTrends.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('rigTrends', 4, t, [rigTrendsPageShot, rigTrendsDiagnosisShot, rigTrendsMaintenanceShot, rigTrendsNightShot])} />
        </GuideCard>
      );

    case 'season':
      return (
        <GuideCard icon={CalendarRange} title={t('season.title')} lead={t('season.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('season', 3, t, [seasonPageShot, seasonWeatherShot, seasonObjectsShot])} />
        </GuideCard>
      );

    case 'control':
      return (
        <GuideCard icon={Gauge} title={t('control.title')} lead={t('control.lead')} isDark={isDark}>
          {/* Limits first: a reader who leaves after one line must know the limits. */}
          <div className="mb-5">
            <Note isDark={isDark}>{t('control.limits')}</Note>
          </div>
          <Steps
            isDark={isDark}
            steps={[
              { title: t('control.step1Title'), body: t('control.step1Body') },
              { title: t('control.step2Title'), body: t('control.step2Body') },
              { title: t('control.step3Title'), body: t('control.step3Body') },
              { title: t('control.step4Title'), body: t('control.step4Body') },
              { title: t('control.step5Title'), body: t('control.step5Body') },
              { title: t('control.step6Title'), body: t('control.step6Body') },
              { title: t('control.step7Title'), body: t('control.step7Body') },
              { title: t('control.step8Title'), body: t('control.step8Body') },
              { title: t('control.step9Title'), body: t('control.step9Body') },
              { title: t('control.step10Title'), body: t('control.step10Body') },
              { title: t('control.step11Title'), body: t('control.step11Body') },
            ]}
          />
          <Note isDark={isDark}>{t('control.note')}</Note>
        </GuideCard>
      );

    case 'control-setup':
      return (
        <GuideCard icon={Wrench} title={t('controlSetup.title')} lead={t('controlSetup.lead')} isDark={isDark}>
          <div className="mb-5">
            <Note isDark={isDark}>{t('controlSetup.limits')}</Note>
          </div>
          <Steps
            isDark={isDark}
            steps={[
              { title: t('controlSetup.step1Title'), body: t('controlSetup.step1Body') },
              { title: t('controlSetup.step2Title'), body: t('controlSetup.step2Body') },
              { title: t('controlSetup.step3Title'), body: t('controlSetup.step3Body') },
              { title: t('controlSetup.step4Title'), body: t('controlSetup.step4Body') },
              { title: t('controlSetup.step5Title'), body: t('controlSetup.step5Body') },
              {
                title: t('controlSetup.step6Title'),
                body: t('controlSetup.step6Body'),
                extra: (
                  <Screenshot
                    src={controlSetupStorageShot}
                    alt={t('controlSetup.step6Alt')}
                    caption={t('controlSetup.step6Caption')}
                    isDark={isDark}
                    width="max-w-2xl @min-[66rem]:max-w-none"
                  />
                ),
              },
              { title: t('controlSetup.step7Title'), body: t('controlSetup.step7Body') },
              { title: t('controlSetup.step8Title'), body: t('controlSetup.step8Body') },
              { title: t('controlSetup.step9Title'), body: t('controlSetup.step9Body') },
              { title: t('controlSetup.step10Title'), body: t('controlSetup.step10Body') },
              { title: t('controlSetup.step11Title'), body: t('controlSetup.step11Body') },
            ]}
          />
          <Note isDark={isDark}>{t('controlSetup.note')}</Note>
        </GuideCard>
      );

    case 'rig-setup':
      return (
        <GuideCard icon={Cpu} title={t('rigSetup.title')} lead={t('rigSetup.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('rigSetup', 3, t, [rigSetupHardwareShot, rigSetupReducerShot, rigSetupNightShot])} />
          <Note isDark={isDark}>{t('rigSetup.note')}</Note>
        </GuideCard>
      );

    case 'telescopes':
      return (
        <GuideCard icon={Telescope} title={t('telescopes.title')} lead={t('telescopes.lead')} isDark={isDark}>
          <Terms
            isDark={isDark}
            label={t('telescopes.supportedLabel')}
            items={[
              { t: t('telescopes.seestarTerm'), d: t('telescopes.seestarDef') },
              { t: t('telescopes.asiairTerm'), d: t('telescopes.asiairDef') },
              { t: t('telescopes.dwarfTerm'), d: t('telescopes.dwarfDef') },
              {
                t: t('telescopes.smbTerm'),
                d: (
                  <Trans
                    i18nKey="telescopes.smbDef"
                    ns="help"
                    components={{
                      1: (
                        <button
                          type="button"
                          onClick={() => navigate('custom-smb')}
                          className={`font-medium underline underline-offset-2 hover:no-underline ${
                            isDark ? 'text-accent-400' : 'text-accent-700'
                          }`}
                        />
                      ),
                    }}
                  />
                ),
              },
            ]}
          />
          <p className={`px-1 pb-2 text-[0.625rem] font-semibold ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('telescopes.addItLabel')}
          </p>
          <Steps
            isDark={isDark}
            steps={[
              {
                title: t('telescopes.step1Title'),
                extra: (
                  <Screenshot
                    src={settingsTelescopesShot}
                    alt={t('gettingStarted.step1AltA')}
                    caption={t('gettingStarted.captionSettingsTelescopes')}
                    isDark={isDark}
                    width="max-w-2xl @min-[66rem]:max-w-none"
                  />
                ),
              },
              {
                title: t('telescopes.step2Title'),
                body: t('telescopes.step2Body'),
                extra: (
                  <Screenshot
                    src={addTelescopeModalShot}
                    alt={t('telescopes.altAddSmartTelescope')}
                    caption={t('gettingStarted.captionAddSmartTelescope')}
                    isDark={isDark}
                    width="max-w-2xl @min-[66rem]:max-w-none"
                  />
                ),
              },
              {
                title: t('telescopes.step3Title'),
                body: (
                  <>
                    <p className="mb-3">{t('telescopes.step3Body')}</p>
                    <ConnectionMethodTabs isDark={isDark} t={t} />
                  </>
                ),
              },
            ]}
          />
          <Note isDark={isDark}>
            {t('telescopes.note')}
          </Note>
        </GuideCard>
      );

    case 'custom-smb':
      return (
        <GuideCard
          icon={Server}
          title={t('customSmb.title')}
          lead={t('customSmb.lead')}
          isDark={isDark}
        >
          <p className={`text-[0.9375rem] leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {t('customSmb.introBefore')}{' '}
            <Code isDark={isDark}>{t('customSmb.introCode')}</Code>. {t('customSmb.introAfter')}
          </p>
          <pre className={`mt-3 overflow-x-auto p-3.5 rounded-xl text-xs leading-relaxed border ${
            isDark ? 'bg-slate-900 text-slate-300 border-slate-800' : 'bg-white text-slate-700 border-slate-200'
          }`}>{t('customSmb.folderTree')}</pre>
          <div className="mt-5">
            <Terms
              isDark={isDark}
              items={[
                { t: t('customSmb.objectFolderTerm'), d: t('customSmb.objectFolderDef') },
                { t: t('customSmb.sessionFolderTerm'), d: t('customSmb.sessionFolderDef') },
                { t: t('customSmb.lightsTerm'), d: t('customSmb.lightsDef') },
                { t: t('customSmb.subframesTerm'), d: t('customSmb.subframesDef') },
                { t: t('customSmb.metaJsonTerm'), d: t('customSmb.metaJsonDef') },
                { t: t('customSmb.filenamesTerm'), d: t('customSmb.filenamesDef') },
              ]}
            />
          </div>
          <Note isDark={isDark}>
            {t('customSmb.note')}
          </Note>
        </GuideCard>
      );

    case 'importing':
      return (
        <GuideCard icon={Download} title={t('importing.title')} lead={t('importing.lead')} isDark={isDark}>
          <Bullets
            isDark={isDark}
            items={[
              <>{t('importing.bullet1')}</>,
              <>{t('importing.bullet2')}</>,
              <>{t('importing.bullet3')}</>,
              <>{t('importing.bullet4')}</>,
              <>{t('importing.bullet5')}</>,
              <>{t('importing.bullet6')}</>,
            ]}
          />
          <ScreenshotPair>
            <Screenshot src={syncDropdownShot} alt={t('importing.altSyncDropdown')} caption={t('importing.captionTopBarTelescopes')} isDark={isDark} />
            <Screenshot src={backupStatusShot} alt={t('importing.altBackupStatus')} caption={t('importing.captionBackupStatus')} isDark={isDark} />
          </ScreenshotPair>
          <Note isDark={isDark}>
            {t('importing.note')}
          </Note>
        </GuideCard>
      );

    case 'uploading':
      return (
        <GuideCard icon={Upload} title={t('uploading.title')} lead={t('uploading.lead')} isDark={isDark}>
          <Bullets
            isDark={isDark}
            items={[
              <>{t('uploading.bullet1')}</>,
              <>{t('uploading.bullet2')}</>,
              <>{t('uploading.bullet3')}</>,
            ]}
          />
          <ScreenshotPair>
            <Screenshot src={uploadFilesShot} alt={t('uploading.altUploadFiles')} caption={t('uploading.captionUploadFiles')} isDark={isDark} />
            <Screenshot src={newObservationShot} alt={t('uploading.altNewObservation')} caption={t('uploading.captionNewObservation')} isDark={isDark} />
          </ScreenshotPair>
        </GuideCard>
      );

    case 'manual-import':
      return (
        <div className="space-y-6">
        <GuideCard
          icon={HardDrive}
          title={t('manualImport.title')}
          lead={t('manualImport.lead')}
          isDark={isDark}
        >
          <Steps
            isDark={isDark}
            steps={[
              {
                title: t('manualImport.step1Title'),
                body: t('manualImport.step1Body'),
                extra: (
                  <Screenshot
                    src={linkedChooseWayShot}
                    alt={t('manualImport.step1Alt')}
                    caption={t('manualImport.step1Caption')}
                    isDark={isDark}
                    width="max-w-2xl @min-[66rem]:max-w-none"
                  />
                ),
              },
              {
                title: t('manualImport.step2Title'),
                body: t('manualImport.step2Body'),
                extra: (
                  <Screenshot
                    src={manualImportFolderPickerShot}
                    alt={t('manualImport.step2Alt')}
                    caption={t('manualImport.step2Caption')}
                    isDark={isDark}
                    width="max-w-2xl @min-[66rem]:max-w-none"
                  />
                ),
              },
              {
                title: t('manualImport.step3Title'),
                body: (
                  <Trans
                    i18nKey="manualImport.step3Body"
                    ns="help"
                    components={{ 1: <Code isDark={isDark} />, 3: <Code isDark={isDark} /> }}
                  />
                ),
                extra: (
                  <Screenshot
                    src={manualImportUncPathShot}
                    alt={t('manualImport.step3Alt')}
                    caption={t('manualImport.step3Caption')}
                    isDark={isDark}
                    width="max-w-2xl @min-[66rem]:max-w-none"
                  />
                ),
              },
              {
                title: t('manualImport.step4Title'),
                body: t('manualImport.step4Body'),
              },
            ]}
          />
          <Note isDark={isDark}>
            {t('manualImport.note')}
          </Note>
        </GuideCard>

        <GuideCard
          icon={UserCog}
          title={t('giveAccess.title')}
          lead={t('giveAccess.lead')}
          isDark={isDark}
        >
          <ServiceAccountTabs isDark={isDark} t={t} />
          <Note isDark={isDark}>
            {t('giveAccess.note')}
          </Note>
        </GuideCard>
        </div>
      );

    case 'linked-folders':
      return (
        <div className="space-y-6">
          <GuideCard icon={Link2} title={t('linkedFolders.title')} lead={t('linkedFolders.lead')} isDark={isDark}>
            <Steps
              isDark={isDark}
              steps={[
                {
                  title: t('linkedFolders.step1Title'),
                  body: t('linkedFolders.step1Body'),
                  extra: (
                    <Screenshot
                      src={linkedChooseWayShot}
                      alt={t('linkedFolders.step1Alt')}
                      caption={t('linkedFolders.step1Caption')}
                      isDark={isDark}
                      width="max-w-sm @min-[66rem]:max-w-none"
                    />
                  ),
                },
                {
                  title: t('linkedFolders.step2Title'),
                  body: t('linkedFolders.step2Body'),
                  extra: (
                    <Screenshot
                      src={linkedChooseFolderShot}
                      alt={t('linkedFolders.step2Alt')}
                      caption={t('linkedFolders.step2Caption')}
                      isDark={isDark}
                      width="max-w-md @min-[66rem]:max-w-none"
                    />
                  ),
                },
                { title: t('linkedFolders.step3Title'), body: t('linkedFolders.step3Body') },
                {
                  title: t('linkedFolders.step4Title'),
                  body: t('linkedFolders.step4Body'),
                  extra: (
                    <Screenshot
                      src={linkedReviewShot}
                      alt={t('linkedFolders.step4Alt')}
                      caption={t('linkedFolders.step4Caption')}
                      isDark={isDark}
                      width="max-w-md @min-[66rem]:max-w-none"
                    />
                  ),
                },
                {
                  title: t('linkedFolders.step5Title'),
                  body: t('linkedFolders.step5Body'),
                  extra: (
                    <Screenshot
                      src={linkedKeepUpdatedShot}
                      alt={t('linkedFolders.step5Alt')}
                      caption={t('linkedFolders.step5Caption')}
                      isDark={isDark}
                      width="max-w-md @min-[66rem]:max-w-none"
                    />
                  ),
                },
              ]}
            />
            <Note isDark={isDark}>{t('linkedFolders.note')}</Note>
          </GuideCard>

          <GuideCard
            icon={Link2}
            title={t('linkedFoldersManage.title')}
            lead={t('linkedFoldersManage.lead')}
            isDark={isDark}
          >
            <Terms
              isDark={isDark}
              items={[
                { t: t('linkedFoldersManage.rescanTerm'), d: t('linkedFoldersManage.rescanDesc') },
                { t: t('linkedFoldersManage.editTerm'), d: t('linkedFoldersManage.editDesc') },
                { t: t('linkedFoldersManage.unlinkTerm'), d: t('linkedFoldersManage.unlinkDesc') },
                { t: t('linkedFoldersManage.offlineTerm'), d: t('linkedFoldersManage.offlineDesc') },
                { t: t('linkedFoldersManage.missingTerm'), d: t('linkedFoldersManage.missingDesc') },
              ]}
            />
            <Screenshot
              src={linkedSettingsShot}
              alt={t('linkedFoldersManage.settingsAlt')}
              caption={t('linkedFoldersManage.settingsCaption')}
              isDark={isDark}
              width="max-w-2xl"
            />
            <Note isDark={isDark}>{t('linkedFoldersManage.note')}</Note>
          </GuideCard>
        </div>
      );

    case 'archive':
      return (
        <div className="space-y-6">
          <GuideCard icon={ArchiveIcon} title={t('archive.title')} lead={t('archive.lead')} isDark={isDark}>
            <Steps
              isDark={isDark}
              steps={[
                {
                  title: t('archive.step1Title'),
                  body: t('archive.step1Body'),
                  extra: (
                    <Screenshot
                      src={archiveChooseDiskShot}
                      alt={t('archive.step1Alt')}
                      caption={t('archive.step1Caption')}
                      isDark={isDark}
                      width="max-w-sm @min-[66rem]:max-w-none"
                    />
                  ),
                },
                {
                  title: t('archive.step2Title'),
                  body: t('archive.step2Body'),
                  extra: (
                    <Screenshot
                      src={archiveWhatToCopyShot}
                      alt={t('archive.step2Alt')}
                      caption={t('archive.step2Caption')}
                      isDark={isDark}
                      width="max-w-2xl @min-[66rem]:max-w-none"
                    />
                  ),
                },
                {
                  title: t('archive.step3Title'),
                  body: t('archive.step3Body'),
                  extra: (
                    <Screenshot
                      src={archiveScheduleShot}
                      alt={t('archive.step3Alt')}
                      caption={t('archive.step3Caption')}
                      isDark={isDark}
                      width="max-w-2xl @min-[66rem]:max-w-none"
                    />
                  ),
                },
                {
                  title: t('archive.step4Title'),
                  body: t('archive.step4Body'),
                  extra: (
                    <Screenshot
                      src={archiveCleanupShot}
                      alt={t('archive.step4Alt')}
                      caption={t('archive.step4Caption')}
                      isDark={isDark}
                      width="max-w-2xl @min-[66rem]:max-w-none"
                    />
                  ),
                },
                { title: t('archive.step5Title'), body: t('archive.step5Body') },
              ]}
            />
            <Note isDark={isDark}>{t('archive.note')}</Note>
          </GuideCard>

          <GuideCard
            icon={ArchiveIcon}
            title={t('archiveManage.title')}
            lead={t('archiveManage.lead')}
            isDark={isDark}
          >
            <Terms
              isDark={isDark}
              items={[
                { t: t('archiveManage.runTerm'), d: t('archiveManage.runDesc') },
                { t: t('archiveManage.browseTerm'), d: t('archiveManage.browseDesc') },
                { t: t('archiveManage.turnOffTerm'), d: t('archiveManage.turnOffDesc') },
                { t: t('archiveManage.editTerm'), d: t('archiveManage.editDesc') },
              ]}
            />
            <Screenshot
              src={archiveOverviewShot}
              alt={t('archiveManage.overviewAlt')}
              caption={t('archiveManage.overviewCaption')}
              isDark={isDark}
              width="max-w-2xl"
            />
          </GuideCard>

          <GuideCard
            icon={ArchiveIcon}
            title={t('archiveRestore.title')}
            lead={t('archiveRestore.lead')}
            isDark={isDark}
          >
            <Steps
              isDark={isDark}
              steps={[
                {
                  title: t('archiveRestore.step1Title'),
                  body: t('archiveRestore.step1Body'),
                  extra: (
                    <Screenshot
                      src={archiveBrowseShot}
                      alt={t('archiveRestore.step1Alt')}
                      caption={t('archiveRestore.step1Caption')}
                      isDark={isDark}
                      width="max-w-sm @min-[66rem]:max-w-none"
                    />
                  ),
                },
                {
                  title: t('archiveRestore.step2Title'),
                  body: t('archiveRestore.step2Body'),
                  extra: (
                    <Screenshot
                      src={archiveRestoreShot}
                      alt={t('archiveRestore.step2Alt')}
                      caption={t('archiveRestore.step2Caption')}
                      isDark={isDark}
                      width="max-w-sm @min-[66rem]:max-w-none"
                    />
                  ),
                },
                { title: t('archiveRestore.step3Title'), body: t('archiveRestore.step3Body') },
              ]}
            />
          </GuideCard>
        </div>
      );

    case 'backup':
      return (
        <GuideCard icon={DatabaseBackup} title={t('backup.title')} lead={t('backup.lead')} isDark={isDark}>
          <Steps
            isDark={isDark}
            steps={[1, 2, 3, 4].map(n => ({ title: t(`backup.step${n}Title`), body: t(`backup.step${n}Body`) }))}
          />
          <Terms
            isDark={isDark}
            label={t('backup.foldersLabel')}
            items={DATA_FOLDERS.map(f => ({ t: f.system, d: <Code isDark={isDark}>{f.path}</Code> }))}
          />
          <Note isDark={isDark}>{t('backup.note')}</Note>
        </GuideCard>
      );

    case 'plugins':
      return (
        <GuideCard icon={Plug} title={t('plugins.title')} lead={t('plugins.lead')} isDark={isDark}>
          <Steps
            isDark={isDark}
            steps={[1, 2, 3, 4].map(n => ({
              title: t(`plugins.step${n}Title`),
              body: t(`plugins.step${n}Body`),
              extra: n === 2 ? <Screenshot src={pluginsConsentShot} alt={t('plugins.shotAlt')} caption={t('plugins.shotCaption')} isDark={isDark} width="max-w-2xl @min-[66rem]:max-w-none" /> : null,
            }))}
          />
          <Terms
            isDark={isDark}
            label={t('plugins.scopesLabel')}
            items={['library', 'files', 'location', 'planner', 'forecast', 'equipment'].map(k => ({
              t: t(`plugins.${k}Term`),
              d: <span className="break-words">{t(`plugins.${k}Def`)}</span>,
            }))}
          />
          <Note isDark={isDark}>{t('plugins.note')}</Note>
        </GuideCard>
      );

    case 'pixinsight':
      return (
        <GuideCard icon={Puzzle} title={t('pixinsight.title')} lead={t('pixinsight.lead')} isDark={isDark}>
          <Steps
            isDark={isDark}
            steps={[
              { title: t('pixinsight.step1Title'), body: t('pixinsight.step1Body') },
              { title: t('pixinsight.step2Title'), body: t('pixinsight.step2Body') },
              { title: t('pixinsight.step3Title'), body: t('pixinsight.step3Body') },
              { title: t('pixinsight.step4Title'), body: t('pixinsight.step4Body') },
            ]}
          />
          <Terms
            isDark={isDark}
            label={t('pixinsight.useLabel')}
            items={[
              { t: 'Library & Download', d: t('pixinsight.useDownload') },
              { t: 'Calibration Library', d: t('pixinsight.useCalibration') },
              { t: 'Project Sync', d: t('pixinsight.usePublish') },
            ]}
          />
          <p className={`-mt-5 mb-8 px-1 text-sm ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>{t('pixinsight.useMore')}</p>
          <Terms
            isDark={isDark}
            label={t('pixinsight.troubleLabel')}
            items={[
              { t: t('pixinsight.troubleUrlTitle'), d: t('pixinsight.troubleUrlBody') },
              { t: t('pixinsight.troubleHttpTitle'), d: t('pixinsight.troubleHttpBody') },
              { t: t('pixinsight.troubleToolsTitle'), d: t('pixinsight.troubleToolsBody') },
            ]}
          />
          <p className="px-1 text-sm text-slate-500">{t('pixinsight.scripts')}</p>
        </GuideCard>
      );

    case 'mobile-devices':
      return (
        <GuideCard icon={Smartphone} title={t('mobileDevices.title')} lead={t('mobileDevices.lead')} isDark={isDark}>
          <Steps
            isDark={isDark}
            steps={[
              {
                title: t('mobileDevices.step1Title'),
                body: (
                  <>
                    <p>{t('mobileDevices.step1Body')}</p>
                    <div className="flex flex-wrap gap-2 mt-2">
                      <a
                        href="https://apps.apple.com/us/app/nebulis/id6769902885"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                      >
                        {t('mobileDevices.appStoreLink')}
                      </a>
                      <a
                        href="https://play.google.com/store/apps/details?id=com.nebulis.app"
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                      >
                        {t('mobileDevices.googlePlayLink')}
                      </a>
                    </div>
                  </>
                ),
                extra: (
                  <Screenshot
                    src={mobileMenuShot}
                    alt={t('mobileDevices.step1Alt')}
                    caption={t('mobileDevices.step1Caption')}
                    isDark={isDark}
                    width="max-w-sm @min-[66rem]:max-w-none"
                  />
                ),
              },
              {
                title: t('mobileDevices.step2Title'),
                body: (
                  <Trans
                    i18nKey="mobileDevices.step2Body"
                    ns="help"
                    components={{ 1: <Code isDark={isDark} />, 3: <Code isDark={isDark} /> }}
                  />
                ),
                extra: (
                  <Screenshot
                    src={mobileQrShot}
                    alt={t('mobileDevices.step2Alt')}
                    caption={t('mobileDevices.step2Caption')}
                    isDark={isDark}
                    width="max-w-xs @min-[66rem]:max-w-none"
                  />
                ),
              },
              {
                title: t('mobileDevices.step3Title'),
                body: (
                  <Trans
                    i18nKey="mobileDevices.step3Body"
                    ns="help"
                    components={{ 1: <Code isDark={isDark} />, 3: <Code isDark={isDark} /> }}
                  />
                ),
                extra: (
                  <Screenshot
                    src={mobileEnterCodeShot}
                    alt={t('mobileDevices.step3Alt')}
                    caption={t('mobileDevices.step3Caption')}
                    isDark={isDark}
                    width="max-w-xs @min-[66rem]:max-w-none"
                  />
                ),
              },
              {
                title: t('mobileDevices.step4Title'),
                body: t('mobileDevices.step4Body'),
                extra: (
                  <Screenshot
                    src={settingsDevicesShot}
                    alt={t('mobileDevices.step4Alt')}
                    caption={t('mobileDevices.step4Caption')}
                    isDark={isDark}
                    width="max-w-2xl @min-[66rem]:max-w-none"
                  />
                ),
              },
            ]}
          />
          <Note isDark={isDark}>{t('mobileDevices.note')}</Note>
        </GuideCard>
      );

    case 'single-sign-on':
      return (
        <div className="space-y-6">
          <GuideCard icon={KeyRound} title={t('sso.title')} lead={t('sso.lead')} isDark={isDark}>
            <Steps
              isDark={isDark}
              steps={[1, 2, 3, 4, 5].map(n => ({
                title: t(`sso.step${n}Title`),
                body: t(`sso.step${n}Body`),
                extra:
                  n === 1 ? <Screenshot src={ssoLoginShot} alt={t('sso.shotLoginAlt')} caption={t('sso.shotLoginCaption')} isDark={isDark} width="max-w-xs @min-[66rem]:max-w-none" />
                  : n === 3 ? <Screenshot src={ssoLinkShot} alt={t('sso.shotLinkAlt')} caption={t('sso.shotLinkCaption')} isDark={isDark} width="max-w-2xl @min-[66rem]:max-w-none" />
                  : null,
              }))}
            />
            <Note isDark={isDark}>{t('sso.note')}</Note>
          </GuideCard>

          <GuideCard icon={Wrench} title={t('sso.setupTitle')} lead={t('sso.setupLead')} isDark={isDark}>
            <Steps
              isDark={isDark}
              steps={[1, 2, 3, 4].map(n => ({
                title: t(`sso.setup${n}Title`),
                body: t(`sso.setup${n}Body`),
                extra: n === 3 ? <Screenshot src={ssoSettingsShot} alt={t('sso.shotSettingsAlt')} caption={t('sso.shotSettingsCaption')} isDark={isDark} width="max-w-2xl @min-[66rem]:max-w-none" /> : null,
              }))}
            />
            <Terms
              isDark={isDark}
              label={t('sso.providersLabel')}
              items={SSO_PROVIDERS.map(({ name, issuer, noteKey }) => ({
                t: name,
                d: (
                  <>
                    <span className="break-all"><Code isDark={isDark}>{issuer}</Code></span>
                    <span className="mt-1 block break-words">{t(noteKey)}</span>
                  </>
                ),
              }))}
            />
            <Terms
              isDark={isDark}
              items={['email', 'autoCreate', 'address', 'http'].map(k => ({
                t: t(`sso.${k}Term`),
                d: <span className="break-words">{t(`sso.${k}Def`)}</span>,
              }))}
            />
            <Note isDark={isDark}>{t('sso.setupNote')}</Note>
          </GuideCard>
        </div>
      );

    case 'alerts':
      return (
        <GuideCard icon={Bell} title={t('alerts.title')} lead={t('alerts.lead')} isDark={isDark}>
          <TourSteps isDark={isDark} steps={stepsFor('alerts', 3, t, [settingsAlertsShot, settingsAlertEventsShot, settingsAlertIphoneShot])} />
          <Note isDark={isDark}>{t('alerts.buttonsNote')}</Note>
        </GuideCard>
      );

    case 'troubleshooting':
      return (
        <GuideCard icon={AlertTriangle} title={t('troubleshooting.title')} lead={t('troubleshooting.lead')} isDark={isDark}>
          <Bullets
            isDark={isDark}
            items={[
              <>{t('troubleshooting.bullet1')}</>,
              <>{t('troubleshooting.bullet2')}</>,
              <>{t('troubleshooting.bullet3')}</>,
              <>{t('troubleshooting.bullet4')}</>,
              <>{t('troubleshooting.bullet5')}</>,
              <>{t('troubleshooting.bullet6')}</>,
            ]}
          />
        </GuideCard>
      );
    default: {
      // Every SectionId in NAV_GROUPS must render a body. Without this a newly added
      // id would land on an empty page with no compiler complaint.
      const _exhaustive: never = id;
      void _exhaustive;
      return null;
    }
  }
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Guide card + content primitives                                              */
/* ────────────────────────────────────────────────────────────────────────── */

function GuideCard({
  icon: Icon,
  title,
  lead,
  isDark,
  children,
}: {
  icon: LucideIcon;
  title: string;
  lead?: string;
  isDark: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
      <div className={`flex items-center gap-3 px-5 pt-4 pb-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <span className={`inline-flex items-center justify-center w-9 h-9 rounded-xl ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
          <Icon className="w-4.5 h-4.5" />
        </span>
        <div className="min-w-0">
          <h2 className={`font-display text-lg font-semibold tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</h2>
        </div>
      </div>
      <div className="px-5 py-4 [&>p]:max-w-[52rem]">
        {lead && <p className={`text-[0.9375rem] leading-relaxed mb-4 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{lead}</p>}
        {children}
      </div>
    </div>
  );
}

function Steps({ steps, isDark }: { steps: { title: string; body?: ReactNode; extra?: ReactNode }[]; isDark: boolean }) {
  const heading = isDark ? 'text-slate-100' : 'text-slate-800';
  const body = isDark ? 'text-slate-300' : 'text-slate-600';
  // A guide whose steps carry screenshots puts the text and the picture side by side
  // once the guide column is wide enough, so the frame is used and a long guide stays
  // short. Text-only steps keep a readable measure instead of running the full width.
  const hasShots = steps.some(step => step.extra);
  const pairBelow = (extra: ReactNode) => isValidElement(extra) && extra.type === ScreenshotPair;
  return (
    <ol
      className={
        hasShots
          ? 'flex flex-col gap-0'
          : 'block @min-[70rem]:columns-2 @min-[70rem]:gap-x-10'
      }
    >
      {steps.map((step, i) => (
        <li key={i} className="flex gap-4 break-inside-avoid">
          <div className="flex flex-col items-center">
            <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums ring-1 ring-inset ring-accent-500/30 bg-accent-500/15 ${isDark ? 'text-accent-400' : 'text-accent-700'}`}>
              {i + 1}
            </div>
            {i < steps.length - 1 && (
              <div className={`w-px flex-1 my-1 ${isDark ? 'bg-slate-700' : 'bg-slate-300'}`} />
            )}
          </div>
          <div className="pb-7 pt-0.5 flex-1 min-w-0">
            <div
              className={
                hasShots
                  ? `grid gap-x-8 gap-y-3 @min-[66rem]:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] @min-[66rem]:items-start`
                  : 'max-w-[48rem]'
              }
            >
              <div className="min-w-0">
                <p className={`text-[0.9375rem] font-semibold ${heading}`}>{step.title}</p>
                {step.body && (
                  <div className={`text-[0.9375rem] mt-1 leading-relaxed ${body}`}>
                    {typeof step.body === 'string' ? <ProseText text={step.body} leadClassName={heading} /> : step.body}
                  </div>
                )}
              </div>
              {step.extra && !pairBelow(step.extra) && <div className="min-w-0">{step.extra}</div>}
            </div>
            {step.extra && pairBelow(step.extra) && step.extra}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Builds TourSteps rows from `<ns>.stepNTitle/Body/Alt/Caption` keys. `imgs[i]` is the
 *  screenshot for step i + 1; a guide whose screenshots are not captured yet passes none. */
function stepsFor(ns: string, count: number, t: TFunc, imgs: (string | undefined)[] = []) {
  return Array.from({ length: count }, (_, i) => ({
    title: t(`${ns}.step${i + 1}Title`),
    body: t(`${ns}.step${i + 1}Body`),
    img: imgs[i],
    alt: t(`${ns}.step${i + 1}Alt`),
    caption: t(`${ns}.step${i + 1}Caption`),
  }));
}

function TourSteps({
  steps,
  isDark,
}: {
  steps: { title: string; body: string; img?: string; alt: string; caption: string }[];
  isDark: boolean;
}) {
  return (
    <Steps
      isDark={isDark}
      steps={steps.map(step => ({
        title: step.title,
        body: step.body,
        extra: step.img ? (
          <Screenshot
            src={step.img}
            alt={step.alt}
            caption={step.caption}
            isDark={isDark}
            width="max-w-2xl @min-[66rem]:max-w-none"
          />
        ) : null,
      }))}
    />
  );
}

function Bullets({ items, isDark }: { items: ReactNode[]; isDark: boolean }) {
  const body = isDark ? 'text-slate-300' : 'text-slate-600';
  return (
    <ul className="flex max-w-[48rem] flex-col gap-3">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <span className="mt-2 w-1.5 h-1.5 rounded-full shrink-0 bg-accent-500" />
          <span className={`text-[0.9375rem] leading-relaxed ${body}`}>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function Terms({ items, label, isDark }: { items: { t: string; d: ReactNode }[]; label?: string; isDark: boolean }) {
  const term = isDark ? 'text-slate-200' : 'text-slate-800';
  const def = isDark ? 'text-slate-400' : 'text-slate-600';
  return (
    <div className="mb-8">
      {label && (
        <p className={`px-1 pb-2 text-[0.6875rem] font-semibold ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
          {label}
        </p>
      )}
      <div className={`rounded-2xl border overflow-hidden ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
        {items.map((item, i) => (
          <div
            key={item.t}
            className={`grid grid-cols-1 sm:grid-cols-[13rem_1fr] gap-x-6 gap-y-1 px-4 py-3.5 ${
              i < items.length - 1 ? (isDark ? 'border-b border-slate-800' : 'border-b border-slate-100') : ''
            }`}
          >
            <span className={`text-[0.9375rem] font-semibold ${term}`}>{item.t}</span>
            <span className={`max-w-[52rem] text-[0.9375rem] leading-relaxed ${def}`}>{item.d}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Note({ children, isDark }: { children: ReactNode; isDark: boolean }) {
  return (
    <div
      className={`mt-5 flex gap-3 rounded-xl border p-3.5 text-[0.9375rem] leading-relaxed ${
        isDark ? 'border-slate-700 bg-slate-800/50 text-slate-300' : 'border-slate-200 bg-slate-100 text-slate-700'
      }`}
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent-500" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** The caption bar shared by Screenshot frames. */
function ChromeBar({ caption, isDark }: { caption: string; isDark: boolean }) {
  return (
    <div
      className={`border-b px-3 py-2 text-[0.6875rem] font-medium tracking-wide ${
        isDark ? 'border-slate-800 bg-slate-800/60 text-slate-400' : 'border-slate-200 bg-slate-100 text-slate-500'
      }`}
    >
      {caption}
    </div>
  );
}

/** Underline tabs, the same pattern as Catalogs and Explore. */
function UnderlineTabs<Id extends string>({
  tabs, active, onChange, isDark, label,
}: {
  tabs: { id: Id; label: string; icon?: LucideIcon }[];
  active: Id;
  onChange: (id: Id) => void;
  isDark: boolean;
  label?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={`flex items-center gap-1 border-b ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
      {tabs.map(tab => {
        const isActive = tab.id === active;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`font-display -mb-px inline-flex items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[0.9375rem] font-medium transition-colors ${
              isActive
                ? TAB_ACTIVE
                : `border-transparent ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`
            }`}
          >
            {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

function ConnectionMethodTabs({ isDark, t }: { isDark: boolean; t: TFunc }) {
  const [active, setActive] = useState<'wifi' | 'usb' | 'network'>('wifi');

  const tabs: { id: typeof active; labelKey: string; icon: LucideIcon }[] = [
    { id: 'wifi', labelKey: 'connectionMethodTabs.wifi', icon: Wifi },
    { id: 'usb', labelKey: 'connectionMethodTabs.usb', icon: Usb },
    { id: 'network', labelKey: 'connectionMethodTabs.network', icon: Server },
  ];

  return (
    <div>
      <UnderlineTabs
        tabs={tabs.map(tab => ({ id: tab.id, label: t(tab.labelKey), icon: tab.icon }))}
        active={active}
        onChange={setActive}
        isDark={isDark}
      />

      {active === 'wifi' && (
        <div className="mt-3">
          <p className={`text-[0.9375rem] leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            <Trans
              i18nKey="connectionMethodTabs.wifiBody"
              ns="help"
              components={{ 1: <Code isDark={isDark} />, 3: <Code isDark={isDark} /> }}
            />
          </p>
          <Screenshot
            src={wifiHostnameTestShot}
            alt={t('connectionMethodTabs.wifiAlt')}
            caption={t('connectionMethodTabs.wifiCaption')}
            isDark={isDark}
            width="max-w-lg"
          />
        </div>
      )}

      {active === 'usb' && (
        <div className="mt-3">
          <p className={`text-[0.9375rem] leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {t('connectionMethodTabs.usbBody')}
          </p>
          <Screenshot
            src={usbPathTypedShot}
            alt={t('connectionMethodTabs.usbAlt')}
            caption={t('connectionMethodTabs.usbCaption')}
            isDark={isDark}
            width="max-w-lg"
          />
        </div>
      )}

      {active === 'network' && (
        <div className="mt-3">
          <p className={`text-[0.9375rem] leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            <Trans
              i18nKey="connectionMethodTabs.networkBody"
              ns="help"
              components={{ 1: <Code isDark={isDark} /> }}
            />
          </p>
          <Screenshot
            src={otherSmbShareShot}
            alt={t('connectionMethodTabs.networkAlt')}
            caption={t('connectionMethodTabs.networkCaption')}
            isDark={isDark}
            width="max-w-lg"
          />
        </div>
      )}
    </div>
  );
}

function ServiceAccountTabs({ isDark, t }: { isDark: boolean; t: TFunc }) {
  const [active, setActive] = useState<'windows' | 'macos'>('windows');
  const body = isDark ? 'text-slate-300' : 'text-slate-600';
  const code = <Code isDark={isDark} />;

  const tabs: { id: typeof active; labelKey: string }[] = [
    { id: 'windows', labelKey: 'serviceAccountTabs.windows' },
    { id: 'macos', labelKey: 'serviceAccountTabs.macos' },
  ];

  return (
    <div>
      <UnderlineTabs
        tabs={tabs.map(tab => ({ id: tab.id, label: t(tab.labelKey) }))}
        active={active}
        onChange={setActive}
        isDark={isDark}
      />

      {active === 'windows' && (
        <div className="mt-4">
          <p className={`max-w-[52rem] text-[0.9375rem] leading-relaxed ${body}`}>
            <Trans i18nKey="serviceAccountTabs.winIntro" ns="help" components={{ 1: code }} />
          </p>
          <div className="mt-4">
            <Steps
              isDark={isDark}
              steps={[
                {
                  title: t('serviceAccountTabs.winStep1Title'),
                  body: (
                    <Trans i18nKey="serviceAccountTabs.winStep1Body" ns="help" components={{ 1: code, 3: code }} />
                  ),
                },
                {
                  title: t('serviceAccountTabs.winStep2Title'),
                  body: (
                    <Trans i18nKey="serviceAccountTabs.winStep2Body" ns="help" components={{ 1: code, 3: code }} />
                  ),
                },
                {
                  title: t('serviceAccountTabs.winStep3Title'),
                  body: (
                    <Trans i18nKey="serviceAccountTabs.winStep3Body" ns="help" components={{ 1: code, 3: code }} />
                  ),
                },
                {
                  title: t('serviceAccountTabs.winStep4Title'),
                  body: (
                    <Trans i18nKey="serviceAccountTabs.winStep4Body" ns="help" components={{ 1: code }} />
                  ),
                },
              ]}
            />
          </div>
          <p className={`text-xs mt-1 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            <Trans i18nKey="serviceAccountTabs.winFooter" ns="help" components={{ 1: code, 3: code }} />
          </p>
        </div>
      )}

      {active === 'macos' && (
        <div className="mt-4">
          <p className={`max-w-[52rem] text-[0.9375rem] leading-relaxed ${body}`}>
            {t('serviceAccountTabs.macIntro')}
          </p>
          <div className="mt-4">
            <Steps
              isDark={isDark}
              steps={[
                {
                  title: t('serviceAccountTabs.macStep1Title'),
                  body: (
                    <Trans i18nKey="serviceAccountTabs.macStep1Body" ns="help" components={{ 1: code, 3: code, 5: <em /> }} />
                  ),
                },
                {
                  title: t('serviceAccountTabs.macStep2Title'),
                  body: (
                    <Trans i18nKey="serviceAccountTabs.macStep2Body" ns="help" components={{ 1: code, 3: code }} />
                  ),
                },
                {
                  title: t('serviceAccountTabs.macStep3Title'),
                  body: t('serviceAccountTabs.macStep3Body'),
                },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}

function Screenshot({
  src,
  alt,
  caption,
  isDark,
  width = 'max-w-2xl',
}: {
  src: string;
  alt: string;
  /** Short "breadcrumb" shown in the frame's title bar, e.g. "Settings → Telescopes". */
  caption: string;
  isDark: boolean;
  width?: string;
}) {
  return (
    <div
      className={`mt-3 w-full ${width} overflow-hidden rounded-2xl border ${
        isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'
      }`}
    >
      <ChromeBar caption={caption} isDark={isDark} />
      <div className={isDark ? 'bg-slate-950' : 'bg-slate-50'}>
        <img src={src} alt={alt} className="block w-full h-auto" loading="lazy" />
      </div>
    </div>
  );
}

function ScreenshotPair({ children }: { children: ReactNode }) {
  return <div className="mt-3 grid items-start gap-3 sm:grid-cols-2">{children}</div>;
}

/** Inline code span. `children` is optional because every call site passes it
 *  through `<Trans components={{...}}>` or a `t()` interpolation, where the
 *  matched text is injected as children at runtime, not at the JSX site. */
function Code({ children, isDark }: { children?: ReactNode; isDark: boolean }) {
  return (
    <code className={`px-1.5 py-0.5 rounded-lg text-xs font-mono ${isDark ? 'bg-slate-800 text-accent-400' : 'bg-slate-100 text-accent-700'}`}>
      {children}
    </code>
  );
}

/** What the app does, one short part per job, each with the guides that go further. */
const OVERVIEW_PARTS: { key: string; guides: SectionId[] }[] = [
  { key: 'sort', guides: ['importing', 'tour-library', 'uploading', 'linked-folders'] },
  { key: 'plan', guides: ['tour-forecast', 'darkness', 'tour-explore', 'tour-planner', 'integration'] },
  { key: 'control', guides: ['control', 'dwarf-plan', 'asiair-night'] },
  { key: 'process', guides: ['frames', 'stacking', 'process', 'pixinsight'] },
  { key: 'share', guides: ['albums', 'sharing', 'reports'] },
  { key: 'record', guides: ['logbook', 'season'] },
];

function WhatIsNebulis({ isDark, navigate, t }: { isDark: boolean; navigate: (id: SectionId) => void; t: TFunc }) {
  const heading = isDark ? 'text-slate-100' : 'text-slate-800';
  const body = isDark ? 'text-slate-300' : 'text-slate-600';
  const link = `font-medium underline underline-offset-2 hover:no-underline ${isDark ? 'text-accent-400' : 'text-accent-700'}`;
  const guideLink = (id: SectionId) => {
    const item = ALL_NAV_ITEMS.find(n => n.id === id);
    return item ? (
      <button key={id} type="button" onClick={() => navigate(id)} className={`py-1 text-left ${link}`}>
        {t(item.labelKey)}
      </button>
    ) : null;
  };
  return (
    <GuideCard
      icon={Info}
      title={t('whatIsNebulis.title')}
      lead={t('whatIsNebulis.lead')}
      isDark={isDark}
    >
      <div className={`flex flex-col gap-6 text-[0.9375rem] leading-relaxed ${body}`}>
        <p className="max-w-[52rem]">{t('whatIsNebulis.intro')}</p>
        <div className="grid gap-x-10 gap-y-6 @min-[60rem]:grid-cols-2">
          {OVERVIEW_PARTS.map(({ key, guides }) => (
            <section key={key}>
              <h3 className={`font-semibold ${heading}`}>{t(`whatIsNebulis.${key}Title`)}</h3>
              <p className="mt-1">{t(`whatIsNebulis.${key}Body`)}</p>
              <div className="mt-1 flex flex-wrap gap-x-4 text-sm">{guides.map(guideLink)}</div>
            </section>
          ))}
        </div>
      </div>
      <Note isDark={isDark}>
        <p className="font-semibold">{t('whatIsNebulis.freeTitle')}</p>
        <p className="mt-1">{t('whatIsNebulis.freeBody')}</p>
        <p className="mt-2">{t('whatIsNebulis.adminNote')}</p>
        <div className="mt-1 text-sm">{guideLink('mobile-devices')}</div>
      </Note>
    </GuideCard>
  );
}

function QuickAnswers({ isDark, t }: { isDark: boolean; t: TFunc }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const qas: { key: string; q: string; a: ReactNode }[] = [
    { key: 'sendImages', q: t('quickAnswers.sendImages.q'), a: t('quickAnswers.sendImages.a') },
    { key: 'locationSharing', q: t('quickAnswers.locationSharing.q'), a: t('quickAnswers.locationSharing.a') },
    { key: 'whichTelescopes', q: t('quickAnswers.whichTelescopes.q'), a: t('quickAnswers.whichTelescopes.a') },
    { key: 'firstSteps', q: t('quickAnswers.firstSteps.q'), a: t('quickAnswers.firstSteps.a') },
    { key: 'goAnywhere', q: t('quickAnswers.goAnywhere.q'), a: t('quickAnswers.goAnywhere.a') },
    { key: 'projects', q: t('quickAnswers.projects.q'), a: t('quickAnswers.projects.a') },
    { key: 'stackProcess', q: t('quickAnswers.stackProcess.q'), a: t('quickAnswers.stackProcess.a') },
    { key: 'sharing', q: t('quickAnswers.sharing.q'), a: t('quickAnswers.sharing.a') },
    { key: 'newImages', q: t('quickAnswers.newImages.q'), a: t('quickAnswers.newImages.a') },
    { key: 'findTarget', q: t('quickAnswers.findTarget.q'), a: t('quickAnswers.findTarget.a') },
    { key: 'bestTonight', q: t('quickAnswers.bestTonight.q'), a: t('quickAnswers.bestTonight.a') },
    { key: 'badFrames', q: t('quickAnswers.badFrames.q'), a: t('quickAnswers.badFrames.a') },
    { key: 'deleteCalibration', q: t('quickAnswers.deleteCalibration.q'), a: t('quickAnswers.deleteCalibration.a') },
    { key: 'classicPage', q: t('quickAnswers.classicPage.q'), a: t('quickAnswers.classicPage.a') },
    { key: 'viewOnPhone', q: t('quickAnswers.viewOnPhone.q'), a: t('quickAnswers.viewOnPhone.a') },
    // Reference rather than "how do I start", so it sits last: the answer is a
    // mapping table in prose, and you only want it once a filter has surprised
    // you by leaving something out.
    {
      key: 'objectFilters',
      q: t('quickAnswers.objectFilters.q'),
      a: (
        <div className="flex flex-col gap-3">
          <p>{t('quickAnswers.objectFilters.intro')}</p>
          <div className="[&>div]:mb-0">
            <Terms
              isDark={isDark}
              items={[
                { t: t('quickAnswers.objectFilters.galaxyTerm'), d: t('quickAnswers.objectFilters.galaxyDef') },
                { t: t('quickAnswers.objectFilters.nebulaTerm'), d: t('quickAnswers.objectFilters.nebulaDef') },
                { t: t('quickAnswers.objectFilters.clusterTerm'), d: t('quickAnswers.objectFilters.clusterDef') },
                { t: t('quickAnswers.objectFilters.overlapTerm'), d: t('quickAnswers.objectFilters.overlapDef') },
                { t: t('quickAnswers.objectFilters.libraryTerm'), d: t('quickAnswers.objectFilters.libraryDef') },
              ]}
            />
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className={`rounded-2xl border ${isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}>
      <div className={`flex items-center gap-3 px-5 pt-4 pb-3 border-b ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <span className={`inline-flex items-center justify-center w-9 h-9 rounded-xl ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
          <HelpCircle className="w-4.5 h-4.5" />
        </span>
        <div className="min-w-0">
          <h2 className={`font-display text-lg font-semibold tracking-tight ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('quickAnswers.title')}</h2>
          <p className={`text-xs mt-0.5 ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>{t('quickAnswers.subtitle')}</p>
        </div>
      </div>
      <div className="px-3 py-2 flex flex-col gap-1">
        {qas.map(qa => {
          const isOpen = !!open[qa.key];
          return (
            <div key={qa.key} className={isDark ? 'text-slate-300' : 'text-slate-700'}>
              <button
                onClick={() => setOpen(o => ({ ...o, [qa.key]: !o[qa.key] }))}
                aria-expanded={isOpen}
                className={`w-full flex items-center justify-between gap-4 px-3 py-3 text-left rounded-lg transition-colors ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}`}
              >
                <span className={`text-[0.9375rem] font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{qa.q}</span>
                <ChevronDown className={`w-4 h-4 shrink-0 text-slate-400 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen && (
                <div className={`max-w-[52rem] px-3 pb-3 -mt-1 text-[0.9375rem] leading-relaxed ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {typeof qa.a === 'string' ? <ProseText text={qa.a} leadClassName={isDark ? 'text-slate-200' : 'text-slate-700'} /> : qa.a}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
