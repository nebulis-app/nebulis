import { Suspense, useEffect, useState } from 'react';
import { Navigate, Routes, Route, useLocation, useParams } from 'react-router-dom';
import { lazyRoute } from './lib/chunkReload';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ThemeProvider } from './hooks/useTheme';
import { NavVisibilityProvider } from './hooks/useNavVisibility';
import { Layout } from './components/Layout';
import { RouteErrorBoundary } from './components/RouteErrorBoundary';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OnboardingModal } from './components/OnboardingModal';
import { TourProvider } from './components/tour/TourProvider';
import { TourOverlay } from './components/tour/TourOverlay';
import { WhatsNewGateProvider, useWhatsNewGate } from './contexts/WhatsNewGateContext';

// Route pages are code-split: each loads on first navigation rather than in the
// initial bundle. This keeps the first paint (the Library landing page) from
// having to download the FITS viewer, image editor, Leaflet map, and dnd-kit
// planner up front. Named exports are adapted to the default-export shape lazy()
// expects, and lazyRoute() adds the stale-build reload described in
// lib/chunkReload.ts.
const Gallery = lazyRoute(() => import('./pages/Gallery').then(m => ({ default: m.Gallery })));
const ObjectDetail = lazyRoute(() => import('./pages/ObjectDetail').then(m => ({ default: m.ObjectDetail })));
const ControlCenter = lazyRoute(() => import('./pages/ControlCenter').then(m => ({ default: m.ControlCenter })));

/** The control page used to live at /telescopes/:id/control. Old links and bookmarks land on its new address. */
function LegacyControlRedirect() {
  const { id = '' } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/control/${encodeURIComponent(id)}${search}`} replace />;
}
/** A book used to live at /catalogs/books/:id; its query (a book started from a board or an object) goes along. */
function LegacyBookRedirect() {
  const { id = '' } = useParams();
  const { search } = useLocation();
  return <Navigate to={`/books/${encodeURIComponent(id)}${search}`} replace />;
}
const SettingsPage = lazyRoute(() => import('./pages/Settings').then(m => ({ default: m.SettingsPage })));
const StorageDashboard = lazyRoute(() => import('./components/StorageDashboard').then(m => ({ default: m.StorageDashboard })));
const CompareView = lazyRoute(() => import('./pages/CompareView').then(m => ({ default: m.CompareView })));
const ForecastPage = lazyRoute(() => import('./pages/ForecastPage').then(m => ({ default: m.ForecastPage })));
const ObservationsCalendar = lazyRoute(() => import('./pages/ObservationsCalendar').then(m => ({ default: m.ObservationsCalendar })));
const ObservationDetail = lazyRoute(() => import('./pages/ObservationDetail').then(m => ({ default: m.ObservationDetail })));
const PlannerPage = lazyRoute(() => import('./pages/PlannerPage').then(m => ({ default: m.PlannerPage })));
const NewObservationPage = lazyRoute(() => import('./pages/NewObservationPage').then(m => ({ default: m.NewObservationPage })));
const BackupStatus = lazyRoute(() => import('./pages/BackupStatus').then(m => ({ default: m.BackupStatus })));
const ImageGalleryPage = lazyRoute(() => import('./pages/ImageGalleryPage').then(m => ({ default: m.ImageGalleryPage })));
const HelpPage = lazyRoute(() => import('./pages/HelpPage').then(m => ({ default: m.HelpPage })));
const LinkDevicePage = lazyRoute(() => import('./pages/LinkDevicePage'));
const NotFoundPage = lazyRoute(() => import('./pages/NotFoundPage').then(m => ({ default: m.NotFoundPage })));
const CatalogsHub = lazyRoute(() => import('./pages/CatalogsHub').then(m => ({ default: m.CatalogsHub })));
const CatalogBoard = lazyRoute(() => import('./pages/CatalogBoard').then(m => ({ default: m.CatalogBoard })));
const MyCatalogWall = lazyRoute(() => import('./pages/MyCatalogWall').then(m => ({ default: m.MyCatalogWall })));
const CalibrationLibrary = lazyRoute(() => import('./pages/CalibrationLibrary').then(m => ({ default: m.CalibrationLibrary })));
const RigTrends = lazyRoute(() => import('./pages/RigTrends').then(m => ({ default: m.RigTrends })));
const Logbook = lazyRoute(() => import('./pages/Logbook').then(m => ({ default: m.Logbook })));
const NightReport = lazyRoute(() => import('./pages/print/NightReport').then(m => ({ default: m.NightReport })));
const ObjectReport = lazyRoute(() => import('./pages/print/ObjectReport').then(m => ({ default: m.ObjectReport })));
const ObjectStory = lazyRoute(() => import('./pages/print/ObjectStory').then(m => ({ default: m.ObjectStory })));
const BookPrint = lazyRoute(() => import('./pages/print/BookPrint').then(m => ({ default: m.BookPrint })));
const BooksPage = lazyRoute(() => import('./pages/BooksPage').then(m => ({ default: m.BooksPage })));
const BookEditor = lazyRoute(() => import('./pages/BookEditor').then(m => ({ default: m.BookEditor })));
const LogbookReport = lazyRoute(() => import('./pages/print/LogbookReport').then(m => ({ default: m.LogbookReport })));
const ExplorePage = lazyRoute(() => import('./pages/ExplorePage').then(m => ({ default: m.ExplorePage })));
const ExploreCategoryPage = lazyRoute(() => import('./pages/ExploreCategoryPage').then(m => ({ default: m.ExploreCategoryPage })));
const SkyMapPage = lazyRoute(() => import('./pages/SkyMapPage').then(m => ({ default: m.SkyMapPage })));
import { LoginModal } from './components/LoginModal';
import { ConnectionErrorScreen } from './components/ConnectionErrorScreen';
import { SyncSubframesProvider } from './contexts/SyncSubframesContext';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { getAuthStatus } from './lib/api/auth';
import { getSettings } from './lib/api/settings';
import { hydrateUiSettings } from './lib/uiSettings';

/** How long the app shell waits for the saved UI settings before rendering with this browser's own copy. */
const UI_SETTINGS_WAIT_MS = 3000;

/** True once the signed-in user's UI settings are in localStorage (or the wait gave up), so pages mounted after it
 *  read the user's settings on their first render. Signed out there is nothing to load. */
function useUiSettingsReady(hasToken: boolean): boolean {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!hasToken) return;
    let cancelled = false;
    const timeout = new Promise<void>(resolve => setTimeout(resolve, UI_SETTINGS_WAIT_MS));
    void Promise.race([hydrateUiSettings(), timeout]).then(() => {
      if (!cancelled) setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [hasToken]);
  return !hasToken || loaded;
}

// Shown while a lazily-loaded route chunk is being fetched. Kept intentionally
// minimal so it doesn't flash heavy chrome for the usually-instant local load.
function RouteFallback() {
  return (
    <div className="flex items-center justify-center py-24" role="status" aria-label="Loading">
      <div className="w-6 h-6 rounded-full border-2 border-accent-500/30 border-t-accent-500 animate-spin" />
    </div>
  );
}

/** React Router's client-side navigation never touches native scroll
 *  restoration, so the browser leaves scrollY wherever it was on the previous
 *  page. Clicking an observation from partway down an object page's
 *  observations list landed on the observation page at that same offset
 *  instead of its top. Keyed on pathname only, not search, so filter/tab
 *  changes that only touch query params don't reset scroll underneath the
 *  user. */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

function AppInner() {
  const queryClient = useQueryClient();
  const { refresh: refreshAuth, hasToken } = useAuth();
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const uiSettingsReady = useUiSettingsReady(hasToken);

  const { data: authStatus, isError: authStatusFailed, refetch: retryAuthStatus } = useQuery({
    queryKey: ['auth-status'],
    queryFn: getAuthStatus,
    staleTime: 5 * 60 * 1000,
  });

  useQuery({
    queryKey: ['settings'],
    queryFn: getSettings,
    enabled: hasToken || authStatus?.requiresSetup === true,
    staleTime: 5 * 60 * 1000,
  });

  // requiresSetup (no users) always wins — onboardingCompleted is irrelevant
  // if the user account it was tied to no longer exists.
  const showOnboarding =
    !onboardingDismissed &&
    authStatus?.requiresSetup === true;

  // Show login when users exist but we have no stored token
  const showLogin =
    !showOnboarding &&
    !hasToken &&
    authStatus?.hasUsers === true;

  // No token and the status check itself failed (server unreachable/starting
  // up): authStatus stays undefined forever, so showOnboarding/showLogin above
  // never become true and the full app would otherwise render behind a server
  // that isn't answering, with no way to sign in.
  const showConnectionError =
    !hasToken &&
    authStatusFailed &&
    authStatus === undefined;

  function handleLogin() {
    refreshAuth();
    queryClient.invalidateQueries();
  }

  if (showConnectionError) {
    return <ConnectionErrorScreen onRetry={() => retryAuthStatus()} />;
  }

  if (showOnboarding) {
    return <OnboardingModal onComplete={() => setOnboardingDismissed(true)} />;
  }

  if (showLogin) {
    return <LoginModal onLogin={handleLogin} />;
  }

  if (!uiSettingsReady) {
    return <RouteFallback />;
  }

  return (
    <WhatsNewGateProvider>
      <AppShell onboardingDismissed={onboardingDismissed} />
    </WhatsNewGateProvider>
  );
}

/** Split out of AppInner so it can read the What's New gate via context
 *  (the provider has to sit above it in the tree). See WhatsNewGateContext
 *  for why the tour must not auto-start before that gate settles. */
function AppShell({ onboardingDismissed }: { onboardingDismissed: boolean }) {
  const { settled: whatsNewSettled } = useWhatsNewGate();

  return (
    <TourProvider autoStart={onboardingDismissed && whatsNewSettled}>
      <Layout>
        <ScrollToTop />
        <SyncSubframesProvider>
          <RouteErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<Gallery />} />
                <Route path="/observations" element={<ObservationsCalendar />} />
                <Route path="/observations/new" element={<NewObservationPage />} />
                <Route path="/observations/:objectId/:date" element={<ObservationDetail />} />
                <Route path="/object/:objectId" element={<ObjectDetail />} />
                <Route path="/object/:objectId/compare" element={<CompareView />} />
                <Route path="/storage" element={<StorageDashboard />} />
                <Route path="/forecast" element={<ForecastPage />} />
                <Route path="/planner" element={<PlannerPage />} />
                <Route path="/sky" element={<SkyMapPage />} />
                {/* The wishlist is a tab on Explore now; old links and bookmarks still land on it. */}
                <Route path="/wishlist" element={<Navigate to="/explore?tab=wishlist" replace />} />
                <Route path="/explore" element={<ExplorePage />} />
                <Route path="/explore/:category" element={<ExploreCategoryPage />} />
                <Route path="/catalogs" element={<CatalogsHub />} />
                <Route path="/catalogs/:catalog" element={<CatalogBoard />} />
                <Route path="/catalogs/:catalog/mine" element={<MyCatalogWall />} />
                <Route path="/books" element={<BooksPage />} />
                <Route path="/books/:id" element={<BookEditor />} />
                {/* Books first lived under Catalogs; old links and bookmarks land on their own section. */}
                <Route path="/catalogs/books" element={<Navigate to="/books" replace />} />
                <Route path="/catalogs/books/:id" element={<LegacyBookRedirect />} />
                <Route path="/calibrations" element={<CalibrationLibrary />} />
                <Route path="/logbook" element={<Logbook />} />
                <Route path="/print/night/:objectId/:date" element={<NightReport />} />
                <Route path="/print/object/:objectId" element={<ObjectReport />} />
                <Route path="/print/story/:objectId" element={<ObjectStory />} />
                <Route path="/print/book/:id" element={<BookPrint />} />
                <Route path="/print/logbook" element={<LogbookReport />} />
                <Route path="/telescopes/:id/trends" element={<RigTrends />} />
                <Route path="/backup" element={<BackupStatus />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/control" element={<ControlCenter />} />
                <Route path="/control/:id" element={<ControlCenter />} />
                <Route path="/telescopes/:id/control" element={<LegacyControlRedirect />} />
                <Route path="/image-gallery" element={<ImageGalleryPage />} />
                <Route path="/help" element={<HelpPage />} />
                <Route path="/link" element={<LinkDevicePage />} />
                <Route path="*" element={<NotFoundPage />} />
              </Routes>
            </Suspense>
          </RouteErrorBoundary>
        </SyncSubframesProvider>
      </Layout>
      <TourOverlay />
    </TourProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <NavVisibilityProvider>
          <AuthProvider>
            <AppInner />
          </AuthProvider>
        </NavVisibilityProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
