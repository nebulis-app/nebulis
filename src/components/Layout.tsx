import { Link, useLocation } from 'react-router-dom';
import { Tip } from './ui/Tip';
import { House, Sun, Moon, MoonStar, Settings, Library, Sparkles, EyeOff, CloudMoon, Calendar, Crosshair, RefreshCw, HelpCircle, LogOut, ShieldCheck, Eye, Aperture, NotebookPen, Telescope, ChevronDown, Compass, Menu, X, MapPin, Map as MapIcon, FolderKanban, Images, BookImage, History, Plus, QrCode } from 'lucide-react';
import { isAsiairKind, isScheduleDwarfKind, isSeestarKind } from '../lib/telescopePresets';
import { useEffect, useState, useRef, useLayoutEffect, type ReactElement } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { ReactNode, MouseEvent } from 'react';
import { useTheme, type Theme } from '../hooks/useTheme';
import { useNavVisibility, type NavItemId } from '../hooks/useNavVisibility';
import { getAllTelescopeStatus } from '../lib/api/telescopes';
import { getImportStatus, formatTransportSuffix, triggerImport } from '../lib/api/library';
import { getCurrentUser } from '../lib/api/auth';
import { getUpdateStatus } from '../lib/api/update';
import { clearAuthToken, fetchJSON, getAuthToken } from '../lib/api/client';
import { logoutUser } from '../lib/api/auth';
import { markSignedOut } from '../lib/signOutMark';
import { flushUiSettings } from '../lib/uiSettings';
import { helpLinkForPath } from '../lib/helpSection';
import { useClickOutside } from '../hooks/useClickOutside';
import { useRefreshLibraryOnImport } from '../hooks/useRefreshLibraryOnImport';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useActiveSite } from '../hooks/useActiveSite';
import { useAuth } from '../contexts/AuthContext';
import { WhatsNewAutoPopup } from './help/WhatsNewAutoPopup';
import { LayoutMigrationPrompt } from './library/LayoutMigrationPrompt';
import { WhatsNewForVersion } from './help/WhatsNewForVersion';
import { SupportNebulisModal } from './help/SupportNebulisModal';
import { MobileAppsSection } from './MobileMenu';
import { ProfileMenuLinks } from './ProfileMenuLinks';
import { SitePicker } from './SitePicker';
import { navPillClass, navPillPressableClass } from './ui/navPillClass';
import { BackToTop } from './ui/BackToTop';
import { scrollPageToTop } from '../lib/scrollPageToTop';
import { ConnectDeviceModal } from './settings/ConnectDeviceModal';
import { EnterCodeModal } from './settings/EnterCodeModal';
import { LibraryUnavailableBanner } from './LibraryUnavailableBanner';
import { NavMoreMenu } from './NavMoreMenu';
import { NavRuler } from './NavRuler';
import { fitNav, navStripGap, navTabSize, type NavFit, type NavLabelWidths } from '../lib/navFit';
import { UpdateBanner } from './UpdateBanner';
import { GoTo, type GoToEntry } from './goTo/GoTo';
import { MarkProcessedPrompt } from './MarkProcessedPrompt';
import { TourAnchor } from './tour/TourAnchor';
import { useTour } from './tour/TourProvider';
import { nightSafeColor } from '../lib/nightSafeColor';

interface LayoutProps {
  children: ReactNode;
}

const themeOptions: { id: Theme; labelKey: string; icon: ReactNode }[] = [
  { id: 'light', labelKey: 'appearance.light.label', icon: <Sun className="w-4 h-4" /> },
  { id: 'dark', labelKey: 'appearance.dark.label', icon: <Moon className="w-4 h-4" /> },
  { id: 'dark-classic', labelKey: 'appearance.darkClassic.label', icon: <MoonStar className="w-4 h-4" /> },
  { id: 'space', labelKey: 'appearance.space.label', icon: <Sparkles className="w-4 h-4" /> },
  { id: 'night', labelKey: 'appearance.night.label', icon: <EyeOff className="w-4 h-4" /> },
];

/** Settings and Help have fixed places, so they are not in the configurable list: on desktop both are icons
 *  beside the location, and Help opens the guide for the current page. The phone/tablet drawer ends with both, because it
 *  is the only way to Settings at that width. */
type UtilityNavId = 'settings' | 'help';
const UTILITY_NAV_ITEMS: { id: UtilityNavId; labelKey: string }[] = [
  { id: 'settings', labelKey: 'nav.settings' },
  { id: 'help',     labelKey: 'nav.help' },
];

/** Route/icon/active-match/tour-anchor per top-nav item, keyed by the same
 *  `NavItemId` the Settings → General "Navigation bar" list uses to control
 *  visibility and order. `settings`'s update badge is handled separately in
 *  the render loop since it depends on query state, not anything static here.
 *
 *  Exported so tests/frontend/tourAnchors.test.ts can add these `tourAnchorId`
 *  values to its known-anchor set: its static scan looks for a literal
 *  `<TourAnchor id="...">` in JSX, which this file no longer has now that the
 *  nav strip renders from `orderedItems` instead of one hardcoded link per
 *  item — same "third kind of dynamic id" case that file's own doc comment
 *  anticipates (it already does this for SETTINGS_NAV). */
export const NAV_LINK_CONFIG: Record<NavItemId | UtilityNavId, {
  to: string;
  /** Always an element (never a bare string/fragment) so the compact nav can
   *  `cloneElement` it with a smaller className without asserting the type. */
  icon: ReactElement<{ className?: string }>;
  isActive: (pathname: string) => boolean;
  tourAnchorId?: string;
}> = {
  home: {
    to: '/', icon: <House className="w-4 h-4" />, isActive: (p) => p === '/',
  },
  library: {
    to: '/library', icon: <Library className="w-4 h-4" />, isActive: (p) => p === '/library' || p.startsWith('/library/'), tourAnchorId: 'nav-library',
  },
  projects: {
    to: '/projects', icon: <FolderKanban className="w-4 h-4" />, isActive: (p) => p.startsWith('/projects'),
  },
  observations: {
    to: '/observations', icon: <Calendar className="w-4 h-4" />, isActive: (p) => p.startsWith('/observations') || p === '/season', tourAnchorId: 'nav-observations',
  },
  forecast: {
    to: '/forecast', icon: <CloudMoon className="w-4 h-4" />, isActive: (p) => p === '/forecast',
  },
  planner: {
    to: '/planner', icon: <Crosshair className="w-4 h-4" />, isActive: (p) => p === '/planner',
  },
  sky: {
    to: '/sky', icon: <MapIcon className="w-4 h-4" />, isActive: (p) => p === '/sky',
  },
  control: {
    to: '/control', icon: <Telescope className="w-4 h-4" />, isActive: (p) => p.startsWith('/control'),
  },
  explore: {
    to: '/explore', icon: <Compass className="w-4 h-4" />, isActive: (p) => p.startsWith('/explore') || p.startsWith('/catalogs'),
  },
  calibrations: {
    to: '/calibrations', icon: <Aperture className="w-4 h-4" />, isActive: (p) => p.startsWith('/calibrations'),
  },
  logbook: {
    to: '/logbook', icon: <NotebookPen className="w-4 h-4" />, isActive: (p) => p.startsWith('/logbook'),
  },
  settings: {
    to: '/settings', icon: <Settings className="w-4 h-4" />, isActive: (p) => p === '/settings', tourAnchorId: 'nav-settings',
  },
  help: {
    to: '/help', icon: <HelpCircle className="w-4 h-4" />, isActive: (p) => p === '/help', tourAnchorId: 'nav-help',
  },
};

function avatarInitials(name: string): string {
  const letters = name.match(/\b[A-Za-z]/g) ?? [];
  if (letters.length >= 2) return (letters[0] + letters[letters.length - 1]).toUpperCase();
  if (letters.length === 1) return letters[0].toUpperCase();
  return '?';
}

/** The page's own name for the browser tab, matched by its first path segment. */
function pageTitleFor(pathname: string, t: (key: string, opts?: Record<string, unknown>) => string): string | null {
  if (pathname === '/') return t('nav.home');
  const section = pathname.split('/')[1] ?? '';
  const entries: Record<string, { key: string; ns?: string }> = {
    library: { key: 'nav.library' },
    projects: { key: 'nav.projects' },
    observations: { key: 'nav.observations' },
    season: { key: 'nav.season' },
    object: { key: 'nav.objects' },
    forecast: { key: 'nav.forecast' },
    planner: { key: 'nav.planner' },
    explore: { key: 'nav.explore' },
    catalogs: { key: 'nav.catalogs' },
    calibrations: { key: 'nav.calibrations' },
    logbook: { key: 'nav.logbook' },
    control: { key: 'nav.control' },
    telescopes: { key: 'nav.control' },
    sky: { key: 'nav.sky' },
    storage: { key: 'storageDashboard.title', ns: 'settings' },
    settings: { key: 'nav.settings' },
    help: { key: 'nav.help' },
  };
  const entry = entries[section];
  if (!entry) return null;
  return t(entry.key, entry.ns ? { ns: entry.ns } : undefined);
}

export function Layout({ children }: LayoutProps) {
  const { t, i18n } = useTranslation(['common', 'settings']);
  const { theme, setTheme, isDark, isNight, isSpace, showNebulaBackdrop } = useTheme();
  const { isVisible, orderedItems } = useNavVisibility();
  // Per-telescope status — drives the sync popover, for one scope or several, and says whether there is a Seestar for the Control
  // tab to be about. Cheap because the server caches each hostname's TCP probe for 30 s.
  const { data: allStatus = [] } = useQuery({
    queryKey: ['telescope-status-all'],
    queryFn: getAllTelescopeStatus,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });
  const { isAdmin } = useAuth();
  const hasControl = allStatus.some(s => isSeestarKind(s.kind) || isScheduleDwarfKind(s.kind) || (isAdmin && isAsiairKind(s.kind)));
  // Control is for a Seestar (its controls) or an ASIAIR (its night, read-only, admins only), so it only appears once one is set up.
  const visibleNavItems = orderedItems.filter(item => isVisible(item.id) && (item.id !== 'control' || hasControl));
  const drawerNavItems = [...visibleNavItems, ...UTILITY_NAV_ITEMS];
  // A page taken off the bar stays out of the menus. The search box still finds it.
  const hiddenNavItems = orderedItems.filter(item => !isVisible(item.id) && (item.id !== 'control' || hasControl));
  // Nav strip sizing is a measured decision, not an item count: how many labels fit depends on the room the logo and the
  // right-hand cluster leave. See the sizing effect below and lib/navFit.ts.
  const [navFit, setNavFit] = useState<NavFit>({ compact: false, shown: visibleNavItems.length });
  const isCompactNav = navFit.compact;
  const barNavItems = visibleNavItems.slice(0, navFit.shown);
  const overflowNavItems = visibleNavItems.slice(navFit.shown);
  const navBarRef = useRef<HTMLDivElement | null>(null);
  const navLogoRef = useRef<HTMLAnchorElement | null>(null);
  const navStripRef = useRef<HTMLDivElement | null>(null);
  const navRulerRef = useRef<HTMLDivElement | null>(null);
  const navRightRef = useRef<HTMLDivElement | null>(null);
  const navSignature = `${i18n.language}|${visibleNavItems.map(item => item.id).join(',')}`;
  const { active: tourActive, step: tourStep, start: startTour } = useTour();
  const location = useLocation();
  const mainRef = useRef<HTMLElement | null>(null);
  const previousPathnameRef = useRef(location.pathname);
  // Keep the browser tab and assistive tech informed: the route names the tab,
  // and a route change (not a query/tab tweak) moves focus to the main region.
  useEffect(() => {
    const label = pageTitleFor(location.pathname, t);
    document.title = label ? `${label} · Nebulis` : 'Nebulis';
  }, [location.pathname, t, i18n.language]);
  useEffect(() => {
    if (previousPathnameRef.current === location.pathname) return;
    previousPathnameRef.current = location.pathname;
    mainRef.current?.focus({ preventScroll: true });
  }, [location.pathname]);
  const [profileOpen, setProfileOpen] = useState(false);
  // Pairing modals opened from the profile menu. Held here because the menu
  // unmounts when it closes.
  const [deviceModal, setDeviceModal] = useState<'connect' | 'code' | null>(null);
  const [supportOpen, setSupportOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  // Same key as WhatsNewAutoPopup, which reads it on every load.
  const { data: versionInfo } = useQuery({
    queryKey: ['app-version'],
    queryFn: () => fetchJSON<{ version: string }>('/meta/version'),
    staleTime: 60 * 60 * 1000,
  });
  const appVersion = versionInfo?.version;
  const dropdownRef = useRef<HTMLDivElement>(null);
  const hasToken = Boolean(getAuthToken());

  const { data: currentUser } = useQuery({
    queryKey: ['current-user'],
    queryFn: getCurrentUser,
    enabled: hasToken,
    staleTime: 5 * 60_000,
  });

  // The observing location that Planner, Forecast, Explore and the telescope's
  // "best now" all compute for. Owned here so there is one switch for the app;
  // recorded sessions keep their own site and never read this value.
  const {
    sites: observingSites,
    site: activeSite,
    pending: sitePending,
    switchSite,
    switching: siteSwitching,
  } = useActiveSite({ refetchInterval: 60_000 });
  const locationAccent = 'text-accent-500';

  // Drives the "new update" badge on the Settings nav item. Same query key as
  // SoftwareUpdateCard / UpdateBanner, so this doesn't add an extra request —
  // React Query dedupes concurrent callers. Only admins can act on an update
  // (the Settings > Updates page is admin-only), so non-admins never fetch it.
  const { data: updateStatusData } = useQuery({
    queryKey: ['update-status'],
    queryFn: getUpdateStatus,
    enabled: hasToken && isAdmin,
    refetchInterval: 60_000,
  });
  const hasUpdateAvailable = updateStatusData?.updateAvailable ?? false;

  const showAllScopes = allStatus.length >= 2;
  const onlineCount = allStatus.filter(s => s.online).length;
  // The pill is also rendered as an inert stand-in while the tour's "sync"
  // step runs on a fresh install with no telescope configured. Holding the
  // condition here (rather than inside the JSX) also lets the divider after it
  // disappear when there is no status to divide from.
  const showSyncPlaceholder = allStatus.length === 0 && tourActive && tourStep.id === 'sync';
  const showStatusPill = allStatus.length > 0 || showSyncPlaceholder;
  const [scopesOpen, setScopesOpen] = useState(false);
  const scopesRef = useRef<HTMLDivElement>(null);
  useClickOutside(scopesRef, () => setScopesOpen(false), { enabled: scopesOpen, closeOnEscape: true });

  const { data: importStatusData } = useQuery({
    queryKey: ['import-status'],
    queryFn: getImportStatus,
    refetchInterval: (query) => query.state.data?.running ? 2000 : 15_000,
  });

  const isSyncing = importStatusData?.running ?? false;
  useRefreshLibraryOnImport(importStatusData);

  // Sync is triggered from this dropdown now rather than a "From Telescope"
  // button on the Library page, so there's exactly one place a user reaches
  // for it regardless of which page they're on.
  const queryClient = useQueryClient();
  const syncMutation = useMutation({
    mutationFn: (opts?: { telescopeId?: string; all?: boolean }) => triggerImport(opts),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['import-status'] }),
  });

  useClickOutside(dropdownRef, () => setProfileOpen(false));

  // Hamburger drawer for phones/tablets. `hamburgerButtonRef` is passed
  // alongside `mobileNavRef` (not just the drawer) because the button and the
  // drawer are disconnected DOM subtrees — the button sits in the nav's right
  // cluster, the drawer renders as the nav's sibling below it. Without the
  // button in the "inside" set, useClickOutside's own mousedown listener saw
  // every tap on the button as an outside click and closed the drawer a tick
  // before the button's onClick reopened it, so it could never actually close
  // from its own toggle.
  const isDesktopNav = useMediaQuery('(min-width: 1024px)');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const mobileNavRef = useRef<HTMLDivElement>(null);
  const hamburgerButtonRef = useRef<HTMLButtonElement>(null);
  useClickOutside([hamburgerButtonRef, mobileNavRef], () => setMobileNavOpen(false), { enabled: mobileNavOpen, closeOnEscape: true });
  // The drawer is only CSS-hidden (`lg:hidden`) above the breakpoint, not
  // unmounted, so its open state survives a resize past 1024px. Without this,
  // opening it narrow, widening past desktop, then narrowing again (rotate,
  // fold/unfold, a devtools viewport change) brought it back already open.
  // Adjusted during render (React's documented pattern for resetting state on
  // a prop/derived-value change, using state rather than a ref so it works
  // under the Compiler's render-purity rules) rather than in an effect, so
  // there is no extra commit where the drawer is briefly still open at
  // desktop width.
  const [prevIsDesktopNav, setPrevIsDesktopNav] = useState(isDesktopNav);
  if (prevIsDesktopNav !== isDesktopNav) {
    setPrevIsDesktopNav(isDesktopNav);
    if (isDesktopNav) setMobileNavOpen(false);
  }

  // Sizing pass for the nav strip, in a layout effect so it is applied before paint. The labels are measured in NavRuler,
  // which always holds every tab at both sizes, so the answer never depends on what the bar shows now.
  useLayoutEffect(() => {
    const strip = navStripRef.current;
    const ruler = navRulerRef.current;
    const bar = navBarRef.current;
    const logo = navLogoRef.current;
    const right = navRightRef.current;
    if (!strip || !ruler || !bar || !logo || !right) return;

    const width = (el: Element) => el.getBoundingClientRect().width;
    const labels = (row: Element): NavLabelWidths => {
      const widths = Array.from(row.children, width);
      return { tabs: widths.slice(0, -1), more: widths[widths.length - 1], gap: parseFloat(getComputedStyle(row).columnGap) || 0 };
    };
    const fit = () => {
      const [full, compact] = Array.from(ruler.children, labels);
      // Below lg the strip is `hidden`, which zeroes every width.
      if (compact.more === 0) return;
      const stripStyle = getComputedStyle(strip);
      const room = width(bar) - width(logo) - width(right) - parseFloat(stripStyle.marginLeft) - parseFloat(stripStyle.marginRight);
      const next = fitNav(full, compact, room);
      setNavFit(now => (now.compact === next.compact && now.shown === next.shown ? now : next));
    };
    fit();

    // The logo and the status cluster change width on their own (a longer hostname, the sync pill, the update badge), and
    // the labels do when the self-hosted fonts arrive or the window crosses lg, so all of them are watched.
    const observer = new ResizeObserver(fit);
    for (const el of [bar, logo, right, ...ruler.children]) observer.observe(el);
    return () => observer.disconnect();
  }, [navSignature]);

  async function handleLogout() {
    // Send any setting changed in the last moment while the token is still valid.
    await flushUiSettings();
    // Clear the httpOnly cookie on the server as well as the page's flag. If the server cannot be reached the cookie stays, so
    // the login screen is told not to use it.
    await logoutUser().catch(() => markSignedOut());
    clearAuthToken();
    window.location.reload();
  }

  // Everything the search box can open or do, besides the objects, nights and settings it looks up itself.
  const goToPages: GoToEntry[] = [
    ...[...drawerNavItems, ...hiddenNavItems].map(item => ({ id: `page:${item.id}`, title: t(item.labelKey), to: NAV_LINK_CONFIG[item.id].to, icon: NAV_LINK_CONFIG[item.id].icon })),
    { id: 'page:gallery', title: t('nav.gallery'), to: '/library/gallery', icon: <Images className="w-4 h-4" /> },
    { id: 'page:albums', title: t('nav.albums'), to: '/library/albums', icon: <BookImage className="w-4 h-4" /> },
    { id: 'page:season', title: t('nav.season'), to: '/season', icon: <History className="w-4 h-4" /> },
    { id: 'page:catalogs', title: t('nav.catalogs'), to: '/catalogs', icon: <Compass className="w-4 h-4" /> },
  ].map(page => ({ ...page, kind: 'page' as const }));
  const goToActions: GoToEntry[] = [
    ...(isAdmin && allStatus.some(s => s.configured) && !isSyncing
      ? [{ id: 'action:sync', title: t('goTo.actions.syncAll'), icon: <RefreshCw className="w-4 h-4" />, run: () => syncMutation.mutate({ all: true }) }] : []),
    ...(isAdmin ? [{ id: 'action:observation', title: t('goTo.actions.addObservation'), icon: <Plus className="w-4 h-4" />, to: '/observations/new' }] : []),
    { id: 'action:help', title: t('goTo.actions.helpHere'), icon: <HelpCircle className="w-4 h-4" />, to: helpLinkForPath(location.pathname) },
    ...themeOptions.filter(option => option.id !== theme).map(option => {
      const name = t(option.labelKey, { ns: 'settings' });
      return { id: `action:theme-${option.id}`, title: t('goTo.actions.theme', { name }), icon: <>{option.icon}</>, run: () => setTheme(option.id) };
    }),
    { id: 'action:connect', title: t('mobileMenu.connectPhoneOrTablet'), icon: <QrCode className="w-4 h-4" />, run: () => setDeviceModal('connect') },
    ...(appVersion ? [{ id: 'action:whats-new', title: t('layout.whatsNew'), icon: <Sparkles className="w-4 h-4" />, run: () => setWhatsNewOpen(true) }] : []),
    { id: 'action:tour', title: t('layout.takeTour'), icon: <Compass className="w-4 h-4" />, run: startTour },
  ].map(action => ({ ...action, kind: 'action' as const }));

  // Theme-aware accent for active nav
  const activeNavClass = isNight
    ? 'bg-red-950/50 text-red-400'
    : isSpace
      ? 'bg-violet-900/30 text-violet-400'
      : 'bg-slate-800 text-accent-400';

  return (
    <div className={`min-h-screen ${
      isNight ? 'bg-black text-red-100'
        : isSpace ? 'bg-transparent text-[#c8c3e0]'
          : isDark ? `${showNebulaBackdrop ? 'bg-transparent' : 'bg-slate-950'} text-slate-200`
            : 'bg-slate-50 text-slate-800'
    }`}>
      {/* First-login What's New popup. Mounted at the shell level so every
          authenticated screen gets the check; the component itself renders
          null until it has both /meta/version and the user's lastSeenVersion
          and they differ. */}
      <WhatsNewAutoPopup />

      {/* One-time prompt for libraries still in the old flat layout. Waits for
          the What's New popup to settle and renders nothing once every object
          is converted. */}
      <LayoutMigrationPrompt />

      {/* Desktop auto-update banner. Renders null unless a signed update is
          available for this platform. */}
      <UpdateBanner />

      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[9999] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-accent-500 focus:text-white focus:text-sm focus:font-medium"
      >
        {t('layout.skipToMainContent')}
      </a>
      {/* Navigation */}
      {/* `app-nav` is the hook the theme overrides in index.css target. Without
          it those rules fall back to matching every `nav` on the page. */}
      <nav className={`app-nav sticky top-0 z-50 border-b backdrop-blur-xl ${
        isNight
          ? 'bg-black/95 border-[#2a0808]'
          : isSpace
            ? 'bg-[#0d0b1f]/85 border-[#1e1a40]'
            : isDark
              ? 'bg-slate-950/80 border-slate-800'
              : 'bg-white/80 border-slate-200'
      }`}>
        <div className="max-w-[112.5rem] mx-auto px-4 sm:px-6 lg:px-8">
          <div ref={navBarRef} className="relative flex items-center h-16">
            {/* Logo */}
            <Link to="/" ref={navLogoRef} className="flex items-center group shrink-0">
              <span className="font-display font-bold text-2xl tracking-tight">
                Neb<span className="text-accent-500">ulis</span>
              </span>
            </Link>

            {/* Nav links — text only, starting right after the logo. Order
                and visibility come from Settings → General → Navigation bar
                (useNavVisibility). Whether the items render at full size or
                compact is measured against the room between the logo and the
                right-side cluster, not counted — see the sizing effect above.
                The left margin is fixed in both sizes: it is part of what that
                effect subtracts, so changing it with `compact` would move the
                threshold the cached full-size width is judged against. */}
            <div
              ref={navStripRef}
              data-nav-strip
              className={`relative hidden lg:flex items-center shrink-0 whitespace-nowrap ml-8 mr-2 ${navStripGap(isCompactNav)}`}
            >
              <NavRuler ref={navRulerRef} labels={visibleNavItems.map(item => t(item.labelKey))} more={t('nav.more')} />
              {barNavItems.map(item => {
                const cfg = NAV_LINK_CONFIG[item.id];
                const link = (
                  <NavLink
                    to={cfg.to}
                    active={cfg.isActive(location.pathname)}
                    activeClass={activeNavClass}
                    isDark={isDark}
                    isNight={isNight}
                    compact={isCompactNav}
                  >
                    <span>{t(item.labelKey)}</span>
                  </NavLink>
                );
                return cfg.tourAnchorId ? (
                  <TourAnchor key={item.id} id={cfg.tourAnchorId}>{link}</TourAnchor>
                ) : (
                  <span key={item.id}>{link}</span>
                );
              })}
              {/* The tour points at More for a tab that is in it. */}
              {overflowNavItems.length > 0 && overflowNavItems.reduce(
                (menu, item) => {
                  const anchor = NAV_LINK_CONFIG[item.id].tourAnchorId;
                  return anchor ? <TourAnchor id={anchor}>{menu}</TourAnchor> : menu;
                },
                <NavMoreMenu items={overflowNavItems} activeClass={activeNavClass} compact={isCompactNav} />,
              )}
            </div>

            {/* Right-aligned cluster: telescope sync indicator, observing
                location, Settings and the profile/theme avatar.
                Stays flush right via `ml-auto`; the nav strip above follows the logo. */}
            <div ref={navRightRef} className="flex items-center gap-1 sm:gap-2 ml-auto shrink-0">
              {/* Telescope online / sync indicator. Same dropdown shape for
                  one scope or several: the aggregate pill ("N of M online")
                  opens a popover listing each scope with its own dot, status
                  and a sync button. This is the only place a sync is
                  triggered from now — Library's old standalone "From
                  Telescope" button was removed in favor of it.

                  This pill is normally hidden entirely with zero telescopes
                  configured — but that is exactly the state of every brand-new
                  install, which is also when the product tour's "sync" step
                  runs (it walks the user through adding a telescope, but
                  doesn't require them to finish before moving on). Without a
                  telescope the tour step had nothing to spotlight and fell
                  back to a floating, unhighlighted card. `showSyncPlaceholder`
                  renders an inert stand-in of this same pill for the tour to
                  point at; it opens nothing and shows no dropdown, since there
                  is nothing real to list yet. */}
              {(() => {
                if (!showStatusPill) return null;
                return (
                <div ref={scopesRef} className="relative">
                  <TourAnchor id="top-nav-sync">
                  <Tip
                    text={showSyncPlaceholder
                      ? t('layout.syncPlaceholderTitle')
                      : isSyncing
                        ? t('layout.syncingTitle', {
                            object: importStatusData?.currentObject || t('layout.startingFallback'),
                            suffix: formatTransportSuffix(importStatusData?.telescopeName, importStatusData?.transportKind),
                          })
                        : t('layout.onlineStatus', { online: onlineCount, count: allStatus.length })}
                    describe={false}
                    className="inline-flex"
                  >
                  <button
                    onClick={() => !showSyncPlaceholder && setScopesOpen(s => !s)}
                    // On a phone only the icon shows, so the button carries its own name.
                    aria-label={showSyncPlaceholder ? t('layout.syncPlaceholderTitle') : isSyncing ? t('layout.syncingPill') : t('layout.onlineStatus', { online: onlineCount, count: allStatus.length })}
                    aria-expanded={showSyncPlaceholder ? undefined : scopesOpen}
                    className={`flex items-center gap-1.5 px-2.5 ${navPillClass(isDark)} ${
                      showSyncPlaceholder ? '' : navPillPressableClass(isDark, scopesOpen)
                    }`}
                  >
                    {!showSyncPlaceholder && isSyncing ? (
                      <RefreshCw className={`w-4 h-4 animate-spin shrink-0 ${locationAccent}`} aria-hidden />
                    ) : (
                      // The pill stays neutral like its neighbors; the icon alone says how many are online.
                      <Telescope
                        aria-hidden
                        className={`w-4 h-4 shrink-0 ${
                          showSyncPlaceholder || onlineCount === 0
                            ? isDark ? 'text-slate-500' : 'text-slate-400'
                            : onlineCount === allStatus.length
                              ? isNight ? 'text-red-400' : isSpace ? 'text-violet-300' : isDark ? 'text-emerald-400' : 'text-emerald-600'
                              : isNight ? 'text-red-600' : isDark ? 'text-amber-400' : 'text-amber-700'
                        }`}
                      />
                    )}
                    {/* Between lg and xl the full nav strip needs the room, and the button is still named. */}
                    <span className="hidden sm:inline lg:hidden xl:inline">
                      {showSyncPlaceholder ? t('layout.syncPill') : isSyncing ? t('layout.syncingPill') : t('layout.onlinePill', { online: onlineCount, count: allStatus.length })}
                    </span>
                    {/* Signals "this opens something" — the pill used to look like
                        a static status badge with no hint it was clickable. */}
                    {!showSyncPlaceholder && (
                      <ChevronDown
                        className={`hidden sm:block w-3.5 h-3.5 shrink-0 transition-transform ${scopesOpen ? 'rotate-180' : ''} ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
                      />
                    )}
                  </button>
                  </Tip>
                  </TourAnchor>
                  {scopesOpen && (
                    <div className={`absolute right-0 top-full mt-2 z-50 w-72 rounded-xl border shadow-lg overflow-hidden ${
                      isDark ? 'bg-slate-900 border-slate-700' : 'bg-white border-slate-200'
                    }`}>
                      <div className={`flex items-center justify-between gap-2 px-3 py-2 border-b ${
                        isDark ? 'border-slate-800' : 'border-slate-100'
                      }`}>
                        <span className={`text-[0.6875rem] font-semibold ${
                          isDark ? 'text-slate-500' : 'text-slate-400'
                        }`}>
                          {t('layout.telescopesHeading', { count: allStatus.length })}
                        </span>
                        {showAllScopes && isAdmin && (
                          <button
                            onClick={() => syncMutation.mutate({ all: true })}
                            disabled={isSyncing || syncMutation.isPending}
                            className={`inline-flex items-center gap-1 text-[0.6875rem] font-medium disabled:opacity-40 ${
                              isDark ? 'text-accent-400 hover:text-accent-300' : 'text-accent-600 hover:text-accent-500'
                            }`}
                          >
                            <RefreshCw className="w-3 h-3" />
                            {t('layout.syncAll')}
                          </button>
                        )}
                      </div>
                      {allStatus.map((s, scopeIdx) => {
                        // The toolbar spinner is driven by import status, which is
                        // shared across all telescopes, so a per-row spinner needs
                        // its own signal: the status telescopeId once the server
                        // reports it, and the mutation's own pending variables in
                        // the gap right after clicking (before that status lands).
                        const isThisSyncing =
                          (isSyncing && importStatusData?.telescopeId === s.id) ||
                          (syncMutation.isPending && syncMutation.variables?.telescopeId === s.id);
                        return (
                        <div
                          key={s.id}
                          className={`flex items-center gap-2.5 px-3 py-2 text-sm ${
                            isDark ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: s.online ? nightSafeColor(s.color, isNight, scopeIdx) : 'transparent',
                              boxShadow: s.online ? `0 0 6px ${nightSafeColor(s.color, isNight, scopeIdx)}cc` : undefined,
                              border: s.online ? 'none' : `1px dashed ${isNight ? '#4d1414' : isDark ? '#475569' : '#cbd5e1'}`,
                            }}
                          />
                          <div className="flex-1 min-w-0">
                            <div className={`font-medium truncate ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                              {s.name}
                            </div>
                            <div className={`text-[0.6875rem] truncate ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                              {!s.configured
                                ? t('layout.noHostConfigured')
                                : s.online
                                  ? t('layout.hostnameLatency', { hostname: s.hostname, ms: s.latencyMs })
                                  : t('layout.hostnameOffline', { hostname: s.hostname })}
                            </div>
                          </div>
                          {/* Syncing writes to the library server-side, which is
                              admin-only (POST /api/library/import). Hide the
                              trigger for viewers so the offer matches what the
                              API will actually allow. */}
                          {isAdmin && (
                          <Tip text={isThisSyncing ? t('layout.syncingRow', { name: s.name }) : t('layout.syncRow', { name: s.name })} describe={false} className="inline-flex shrink-0">
                            <button
                              onClick={() => syncMutation.mutate({ telescopeId: s.id })}
                              disabled={!s.configured || isSyncing || syncMutation.isPending}
                              aria-label={isThisSyncing ? t('layout.syncingRow', { name: s.name }) : t('layout.syncRow', { name: s.name })}
                              className={`p-1.5 rounded-lg transition-colors disabled:opacity-30 ${
                                isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-400 hover:bg-slate-100 hover:text-slate-600'
                              }`}
                            >
                              <RefreshCw className={`w-3.5 h-3.5 ${isThisSyncing ? 'animate-spin' : ''}`} />
                            </button>
                          </Tip>
                          )}
                        </div>
                        );
                      })}
                      <Link
                        to="/backup"
                        onClick={() => setScopesOpen(false)}
                        className={`block px-3 py-2 text-xs font-medium border-t ${
                          isDark ? 'border-slate-800 text-accent-400 hover:bg-slate-800/50' : 'border-slate-100 text-accent-600 hover:bg-slate-50'
                        }`}
                      >
                        {t('layout.openBackupStatus')}
                      </Link>
                    </div>
                  )}
                </div>
                );
              })()}

              {/* Current observing location. One control for the whole app:
                  Planner, Forecast, Explore and the telescope's "best now" all
                  read the active site it switches. Hidden until the sites have
                  arrived so it never claims no location is set while loading. */}
              {!sitePending && (
                <>
                  <div className="hidden xl:block">
                    {isAdmin ? (
                      <SitePicker
                        inTopBar
                        isDark={isDark}
                        accentText={locationAccent}
                        sites={observingSites}
                        currentSite={activeSite}
                        fallbackLabel={activeSite?.name ?? t('sitePicker.chooseLocation')}
                        onSelect={switchSite}
                        isSwitching={siteSwitching}
                      />
                    ) : (
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 ${navPillClass(isDark)}`}
                        title={t('sitePicker.observingSites')}
                      >
                        <MapPin className={`h-4 w-4 shrink-0 ${locationAccent}`} aria-hidden />
                        <span className="max-w-[9rem] truncate">{activeSite?.name ?? t('sitePicker.chooseLocation')}</span>
                      </span>
                    )}
                  </div>
                  <div className="xl:hidden">
                    {isAdmin ? (
                      <SitePicker
                        inTopBar
                        isDark={isDark}
                        accentText={locationAccent}
                        sites={observingSites}
                        currentSite={activeSite}
                        fallbackLabel={activeSite?.name ?? t('sitePicker.chooseLocation')}
                        onSelect={switchSite}
                        isSwitching={siteSwitching}
                        compact
                      />
                    ) : (
                      <span
                        className={`inline-flex w-9 items-center justify-center ${navPillClass(isDark)}`}
                        title={activeSite?.name ?? t('sitePicker.chooseLocation')}
                      >
                        <MapPin className={`h-4 w-4 ${locationAccent}`} aria-hidden />
                        <span className="sr-only">{activeSite?.name ?? t('sitePicker.chooseLocation')}</span>
                      </span>
                    )}
                  </div>
                </>
              )}

              <GoTo
                pages={goToPages}
                actions={goToActions}
                isAdmin={isAdmin}
                siteId={activeSite?.id ?? null}
                buttonClassName={`flex items-center justify-center w-9 h-9 rounded-xl transition-colors ${
                  isNight ? 'text-red-600 hover:text-red-500 hover:bg-red-950/20'
                    : isDark ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                      : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100'
                }`}
              />

              {/* Help and Settings — always here, beside the profile menu. Help opens the guide for the page
                  you are on (helpLinkForPath), or the Help start page where there is none. */}
              <div className="hidden lg:flex items-center gap-1">
                <TourAnchor id="nav-help">
                  <Link
                    to={helpLinkForPath(location.pathname)}
                    aria-label={t('nav.help')}
                    title={t('nav.help')}
                    aria-current={NAV_LINK_CONFIG.help.isActive(location.pathname) ? 'page' : undefined}
                    className={`relative flex items-center justify-center w-9 h-9 rounded-xl transition-colors ${
                      NAV_LINK_CONFIG.help.isActive(location.pathname)
                        ? activeNavClass
                        : isNight
                          ? 'text-red-600 hover:text-red-500 hover:bg-red-950/20'
                          : isDark
                            ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                            : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {NAV_LINK_CONFIG.help.icon}
                  </Link>
                </TourAnchor>
                <TourAnchor id="nav-settings">
                  <Link
                    to={NAV_LINK_CONFIG.settings.to}
                    aria-label={t('nav.settings')}
                    title={t('nav.settings')}
                    aria-current={NAV_LINK_CONFIG.settings.isActive(location.pathname) ? 'page' : undefined}
                    className={`relative flex items-center justify-center w-9 h-9 rounded-xl transition-colors ${
                      NAV_LINK_CONFIG.settings.isActive(location.pathname)
                        ? activeNavClass
                        : isNight
                          ? 'text-red-600 hover:text-red-500 hover:bg-red-950/20'
                          : isDark
                            ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                            : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {NAV_LINK_CONFIG.settings.icon}
                    {hasUpdateAvailable && <NavUpdateBadge />}
                  </Link>
                </TourAnchor>
              </div>

              {/* Hamburger — phones and tablets only (hidden on desktop).
                  Opens the slide-down drawer below the nav bar. */}
              <button
                ref={hamburgerButtonRef}
                onClick={() => setMobileNavOpen(o => !o)}
                aria-label={mobileNavOpen ? t('layout.closeNavMenu') : t('layout.openNavMenu')}
                aria-expanded={mobileNavOpen}
                className={`lg:hidden flex items-center justify-center w-9 h-9 rounded-xl transition-colors ${
                  mobileNavOpen
                    ? isNight ? 'bg-red-950/50 text-red-400' : isSpace ? 'bg-violet-900/30 text-violet-300' : isDark ? 'bg-slate-800 text-slate-200' : 'bg-slate-200 text-slate-700'
                    : isNight ? 'text-red-600 hover:bg-red-950/30' : isSpace ? 'text-violet-400 hover:bg-violet-900/20' : isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'
                }`}
              >
                {mobileNavOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>

              {/* Profile / theme dropdown */}
              <div ref={dropdownRef} className="relative">
                <TourAnchor id="top-nav-profile" className="block">
                <Tip text={t('layout.profileSettingsTitle')} describe={false} className="inline-flex">
                <button
                  onClick={() => setProfileOpen(!profileOpen)}
                  aria-label={t('layout.profileSettingsTitle')}
                  className={`relative flex items-center justify-center w-9 h-9 rounded-full text-xs font-bold transition-all ring-1 ${
                    profileOpen
                      ? isNight
                        ? 'ring-red-500 bg-red-900/40 text-red-300'
                        : isSpace
                          ? 'ring-violet-500 bg-violet-900/40 text-violet-300'
                          : isDark
                            ? 'ring-accent-500 bg-accent-500/20 text-accent-300'
                            : 'ring-accent-500 bg-accent-500/15 text-accent-700'
                      : isNight
                        ? 'ring-red-900/60 bg-red-950/30 text-red-500 hover:ring-red-700'
                        : isSpace
                          ? 'ring-violet-900/40 bg-violet-900/20 text-violet-400 hover:ring-violet-600'
                          : isDark
                            ? 'ring-slate-700 bg-slate-800 text-slate-300 hover:ring-slate-500'
                            : 'ring-slate-200 bg-slate-100 text-slate-600 hover:ring-slate-300'
                  }`}
                >
                  {currentUser ? avatarInitials(currentUser.displayName || currentUser.username) : '?'}
                  {hasUpdateAvailable && <NavUpdateBadge />}
                </button>
                </Tip>
                </TourAnchor>

                {profileOpen && (
                  <div className={`absolute right-0 top-full mt-2 w-72 max-h-[calc(100vh-5rem)] overflow-y-auto rounded-2xl border shadow-2xl z-50 ${
                    isNight
                      ? 'bg-[#0a0000] border-[#2a0808]'
                      : isSpace
                        ? 'bg-[#0d0b1f] border-[#1e1a40]'
                        : isDark
                          ? 'bg-slate-900 border-slate-800'
                          : 'bg-white border-slate-200'
                  }`}>

                    {/* User info header */}
                    <div className={`px-4 py-3.5 border-b ${
                      isNight ? 'border-[#2a0808]' : isSpace ? 'border-[#1e1a40]' : isDark ? 'border-slate-800' : 'border-slate-100'
                    }`}>
                      <div className="flex items-center gap-3">
                        <div className={`w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold shrink-0 ${
                          isNight
                            ? 'bg-red-950/50 text-red-400'
                            : isSpace
                              ? 'bg-violet-900/40 text-violet-300'
                              : isDark
                                ? 'bg-accent-500/15 text-accent-400'
                                : 'bg-accent-100 text-accent-700'
                        }`}>
                          {currentUser ? avatarInitials(currentUser.displayName || currentUser.username) : '?'}
                        </div>
                        <div className="min-w-0">
                          <p className={`text-sm font-semibold truncate ${
                            isNight ? 'text-red-300' : isDark ? 'text-slate-200' : 'text-slate-800'
                          }`}>
                            {currentUser?.displayName || currentUser?.username || t('layout.openAccess')}
                          </p>
                          {currentUser?.email && (
                            <p className={`text-xs truncate ${
                              isNight ? 'text-red-800' : isDark ? 'text-slate-500' : 'text-slate-400'
                            }`}>
                              {currentUser.email}
                            </p>
                          )}
                        </div>
                        {/* Role badge */}
                        {currentUser && (
                          <span className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[0.625rem] font-semibold ml-auto ${
                            currentUser.role === 'admin'
                              ? isDark
                                ? 'bg-accent-500/10 text-accent-400'
                                : 'bg-accent-100 text-accent-700'
                              : isNight
                                ? 'bg-red-950/20 text-red-700'
                                : isDark
                                  ? 'bg-slate-700 text-slate-400'
                                  : 'bg-slate-100 text-slate-500'
                          }`}>
                            {currentUser.role === 'admin'
                              ? <><ShieldCheck className="w-2.5 h-2.5" />{t('layout.roleAdmin')}</>
                              : <><Eye className="w-2.5 h-2.5" />{t('layout.roleViewer')}</>
                            }
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Theme picker */}
                    <div className={`px-3 py-2.5`}>
                      <p className={`text-[0.625rem] font-semibold mb-2 px-1 ${
                        isNight ? 'text-red-900' : isDark ? 'text-slate-600' : 'text-slate-400'
                      }`}>{t('layout.themeHeading')}</p>
                      <div className="grid grid-cols-2 gap-1">
                        {themeOptions.map(opt => (
                          <button
                            key={opt.id}
                            onClick={() => { setTheme(opt.id); setProfileOpen(false); }}
                            className={`flex items-center gap-2 px-2.5 py-2 rounded-xl text-left transition ${
                              theme === opt.id
                                ? isNight
                                  ? 'bg-red-950/40 text-red-400'
                                  : isSpace
                                    ? 'bg-violet-900/30 text-violet-300'
                                    : isDark
                                      ? 'bg-accent-500/15 text-accent-400'
                                      : 'bg-accent-300 text-accent-700'
                                : isNight
                                  ? 'text-red-600 hover:bg-red-950/20'
                                  : isDark
                                    ? 'text-slate-400 hover:bg-slate-800'
                                    : 'text-slate-500 hover:bg-slate-50'
                            }`}
                          >
                            <span className={theme === opt.id
                              ? 'text-accent-400'
                              : ''
                            }>
                              {opt.icon}
                            </span>
                            <span className="text-xs font-medium">{t(opt.labelKey, { ns: 'settings' })}</span>
                            {theme === opt.id && (
                              <div className="ml-auto h-1.5 w-1.5 rounded-full bg-accent-500" />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>

                    <MobileAppsSection
                      onConnect={() => { setDeviceModal('connect'); setProfileOpen(false); }}
                      onEnterCode={() => { setDeviceModal('code'); setProfileOpen(false); }}
                    />

                    <ProfileMenuLinks
                      onSupport={() => { setSupportOpen(true); setProfileOpen(false); }}
                      onWhatsNew={appVersion ? () => { setWhatsNewOpen(true); setProfileOpen(false); } : undefined}
                      onTour={() => { setProfileOpen(false); startTour(); }}
                    />

                    {/* Logout — only shown when a token is present */}
                    {hasToken && (
                      <div className={`px-3 pb-2.5 border-t pt-2 ${
                        isNight ? 'border-[#2a0808]' : isSpace ? 'border-[#1e1a40]' : isDark ? 'border-slate-800' : 'border-slate-100'
                      }`}>
                        <button
                          onClick={handleLogout}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-sm transition ${
                            isNight
                              ? 'text-red-600 hover:bg-red-950/30 hover:text-red-400'
                              : isDark
                                ? 'text-slate-400 hover:bg-red-500/10 hover:text-red-400'
                                : 'text-slate-500 hover:bg-red-50 hover:text-red-600'
                          }`}
                        >
                          <LogOut className="w-4 h-4" />
                          {t('layout.signOut')}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </nav>

      {deviceModal === 'connect' && <ConnectDeviceModal isDark={isDark} onClose={() => setDeviceModal(null)} />}
      {deviceModal === 'code' && <EnterCodeModal isDark={isDark} onClose={() => setDeviceModal(null)} />}
      <SupportNebulisModal isOpen={supportOpen} onClose={() => setSupportOpen(false)} fromMenu />
      {appVersion && <WhatsNewForVersion version={appVersion} isOpen={whatsNewOpen} onClose={() => setWhatsNewOpen(false)} />}

      {/* Mobile / tablet nav drawer — slides down under the nav bar.
          Only rendered below lg, where the desktop strip is hidden.

          Layout strategy:
          - Portrait: CSS grid, columns scale with viewport width
            (2 cols on phones, 3 on sm tablets, 4 on md tablets).
          - Landscape: single horizontal scrollable row so items never
            overflow vertically in the constrained height; items are
            compact (icon + label, smaller padding) to stay readable. */}
      {mobileNavOpen && (
        <div
          ref={mobileNavRef}
          className={`lg:hidden sticky top-(--nav-h) z-40 border-b shadow-lg ${
            isNight
              ? 'bg-black/98 border-[#2a0808]'
              : isSpace
                ? 'bg-[#0d0b1f]/98 border-[#1e1a40]'
                : isDark
                  ? 'bg-slate-950/98 border-slate-800'
                  : 'bg-white/98 border-slate-200'
          }`}
        >
          <div className="max-w-[112.5rem] mx-auto px-4 sm:px-6 py-2">
            <div className="portrait:grid portrait:grid-cols-2 portrait:sm:grid-cols-3 portrait:md:grid-cols-4 portrait:gap-1 landscape:flex landscape:flex-nowrap landscape:gap-1 landscape:overflow-x-auto landscape:pb-1 no-scrollbar">
              {drawerNavItems.map(item => {
                const cfg = NAV_LINK_CONFIG[item.id];
                const isActive = cfg.isActive(location.pathname);
                const linkEl = (
                  <Link
                    key={item.id}
                    to={cfg.to}
                    onClick={e => { setMobileNavOpen(false); scrollUpIfAlreadyThere(e, cfg.to, location.pathname); }}
                    className={`relative flex items-center gap-2 rounded-xl font-medium transition-all
                      portrait:px-4 portrait:py-3 portrait:text-sm
                      landscape:shrink-0 landscape:px-3 landscape:py-1.5 landscape:text-xs
                      ${
                        isActive
                          ? activeNavClass
                          : isNight
                            ? 'text-red-600 hover:text-red-500 hover:bg-red-950/20'
                            : isDark
                              ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
                              : 'text-slate-500 hover:text-slate-700 hover:bg-slate-100'
                      }`}
                  >
                    {cfg.icon}
                    <span>{t(item.labelKey)}</span>
                    {item.id === 'settings' && hasUpdateAvailable && (
                      <span
                        aria-hidden
                        className="ml-auto flex items-center justify-center w-3.5 h-3.5 rounded-full bg-red-500 text-white text-[0.625rem] font-bold leading-none"
                      >
                        1
                      </span>
                    )}
                  </Link>
                );
                return cfg.tourAnchorId ? (
                  <TourAnchor key={item.id} id={cfg.tourAnchorId}>{linkEl}</TourAnchor>
                ) : (
                  <span key={item.id}>{linkEl}</span>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Main content — one width for every page, matching the nav frame. */}
      <main
        id="main-content"
        ref={mainRef}
        tabIndex={-1}
        // The sky map and the processing workspace fill the window under the nav, edge to edge; other pages keep the one width.
        className={location.pathname === '/sky' || location.pathname.startsWith('/edit/')
          ? 'focus:outline-none'
          : 'max-w-[112.5rem] mx-auto px-4 sm:px-6 lg:px-8 py-8 focus:outline-none'}
      >
        <LibraryUnavailableBanner />
        {children}
      </main>
      <BackToTop isDark={isDark} />
      <MarkProcessedPrompt />
    </div>
  );
}

/** The router keeps the scroll position when a link points at the page already open, so tapping its tab does nothing.
 *  Make it go to the top. A modified click opens another tab and must leave this one alone. */
function scrollUpIfAlreadyThere(e: MouseEvent, to: string, pathname: string): void {
  if (to !== pathname || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  scrollPageToTop();
}

function NavLink({
  to,
  active,
  activeClass,
  isDark,
  isNight,
  compact,
  children,
}: {
  to: string;
  active: boolean;
  activeClass: string;
  isDark: boolean;
  isNight: boolean;
  compact: boolean;
  children: ReactNode;
}) {
  const { pathname } = useLocation();
  return (
    <Link
      to={to}
      onClick={e => scrollUpIfAlreadyThere(e, to, pathname)}
      aria-current={active ? 'page' : undefined}
      // `transition-colors`, not `transition-all`: the `compact` flag changes
      // this element's padding and font size, and tweening those makes the
      // whole bar shuffle while the window is resized.
      className={`relative flex items-center rounded-xl font-medium transition-colors ${
        navTabSize(compact)
      } ${
        active
          ? activeClass
          : isNight
            ? 'text-red-600 hover:text-red-500'
            : isDark
              ? 'text-slate-400 hover:text-slate-100'
              : 'text-slate-500 hover:text-slate-900'
      }`}
    >
      {/* Hover only brightens the text. A hover fill was nearly the active pill's, so a link under the pointer looked selected too. */}
      {children}
    </Link>
  );
}

/** Small "1" badge signaling an available update. Absolutely positioned
 *  against the nearest `relative` ancestor (NavLink already is one), so it
 *  floats over the top-right corner of whatever it's dropped into. */
function NavUpdateBadge() {
  return (
    <span
      aria-hidden
      className="absolute -top-1 -right-1 flex items-center justify-center w-3.5 h-3.5 rounded-full bg-red-500 text-white text-[0.625rem] font-bold leading-none"
    >
      1
    </span>
  );
}
