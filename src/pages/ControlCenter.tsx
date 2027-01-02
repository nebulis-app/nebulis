/**
 * The control center page. Routes: /control (the telescope used last) and /control/:id.
 *
 * It owns which telescope is showing: the switcher across the top changes the address, and the whole control center below is
 * rebuilt for that telescope, so nothing from one carries over to another. Seestars have a control center; an ASIAIR has a
 * read-only view of its night (AsiairControl), its own app keeping the controls; a DWARF 3 has a page with the shooting schedule
 * it holds (DwarfControl). With none set up, the page says how to add one; a non-admin whose only device is an ASIAIR is told to
 * ask an admin.
 */
import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Telescope, X } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { getAllTelescopeStatus, listTelescopes } from '../lib/api/telescopes';
import { isAsiairKind, isScheduleDwarfKind, isSeestarKind } from '../lib/telescopePresets';
import { choosePaneTelescope, defaultCompanion, isPairImages, pairHref, pickCompanion, pickTelescope, readRemembered, remember } from '../lib/controlTelescope';
import { TelescopeControl } from './TelescopeControl';
import { AsiairControl } from '../components/telescopeControl/AsiairControl';
import { DwarfControl } from './DwarfControl';
import { TelescopeSwitcher } from '../components/telescopeControl/TelescopeSwitcher';
import { buttonClasses } from '../components/telescopeControl/styles';
import { useAuth } from '../contexts/AuthContext';
import { QueryFailure } from '../components/ui/QueryFailure';
import { failedQueries } from '../lib/failedQuery';
import { ControlClockProvider } from '../components/telescopeControl/ControlClock';

// Product names, the same in every language.
const DEVICES = [
  { name: 'Seestar', body: 'telescopeControl.center.emptySeestar' },
  { name: 'ASIAIR', body: 'telescopeControl.center.emptyAsiair' },
  { name: 'DWARF 3', body: 'telescopeControl.center.emptyDwarf' },
] as const;

export function ControlCenter() {
  return <ControlClockProvider><ControlCenterView /></ControlClockProvider>;
}

function ControlCenterView() {
  const { id: requested } = useParams();
  const { search } = useLocation();
  const { t } = useTranslation('settings');
  const { isDark } = useTheme();
  // An ASIAIR's night is admin only (its routes connect to the device).
  const { isAdmin } = useAuth();

  const telescopesQuery = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });
  const { data: telescopes, isPending } = telescopesQuery;
  // The same query the header's online pill makes, so this adds no request.
  const { data: statuses = [] } = useQuery({
    queryKey: ['telescope-status-all'],
    queryFn: getAllTelescopeStatus,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });

  const scopes = (telescopes ?? [])
    .filter(p => (isSeestarKind(p.kind) || isScheduleDwarfKind(p.kind) || (isAdmin && isAsiairKind(p.kind))) && !p.archivedAt)
    .map(p => ({ id: p.id, name: p.name, color: p.color, model: p.model, online: statuses.find(s => s.id === p.id)?.online ?? null }));
  // The same telescope in both panes is for trying the layout with one telescope. It is allowed only in development and tests.
  const allowSame = import.meta.env.DEV;
  const asiairs = new Set((telescopes ?? []).filter(p => isAsiairKind(p.kind)).map(p => p.id));
  const nameOf = (scopeId: string) => scopes.find(x => x.id === scopeId)?.name ?? '';
  const activeId = pickTelescope(scopes, requested ?? null, readRemembered());
  // A DWARF has its own page; the rest of the control center is a Seestar's.
  const isDwarf = (scopeId: string) => (telescopes ?? []).some(p => p.id === scopeId && isScheduleDwarfKind(p.kind));
  // Side by side is for watching two telescopes at once, and a DWARF has no live view: it is never one of the two.
  const liveScopes = scopes.filter(s => !isDwarf(s.id));

  useEffect(() => {
    if (activeId) remember(activeId);
  }, [activeId]);

  if (isPending) return <div aria-busy="true" className="min-h-[40vh]" />;

  // Not "add a telescope": there may well be one.
  if (failedQueries([telescopesQuery]).length > 0) return <div className="py-16"><QueryFailure queries={[telescopesQuery]} /></div>;

  if (activeId === null) {
    // An ASIAIR is there but this viewer may not see it: "add a telescope" would be wrong.
    const adminOnly = !isAdmin && (telescopes ?? []).some(p => isAsiairKind(p.kind) && !p.archivedAt);
    const muted = isDark ? 'text-slate-400' : 'text-slate-500';
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-16 text-center">
        <Telescope className="h-10 w-10 text-accent-500" aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold tracking-tight">{t(adminOnly ? 'telescopeControl.center.adminTitle' : 'telescopeControl.center.emptyTitle')}</h1>
        {adminOnly ? (
          <p className={muted}>{t('telescopeControl.center.adminBody')}</p>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-left">
              {DEVICES.map(device => (
                <Fragment key={device.name}>
                  <dt className="font-semibold">{device.name}</dt>
                  <dd className={muted}>{t(device.body)}</dd>
                </Fragment>
              ))}
            </dl>
            <Link to="/settings?tab=hardware" className={buttonClasses(isDark, 'accent')}>{t('telescopeControl.center.emptyButton')}</Link>
          </>
        )}
      </div>
    );
  }

  const companionId = activeId !== null && isDwarf(activeId) ? null : pickCompanion(liveScopes, activeId, new URLSearchParams(search).get('with'), allowSame);
  const singleSearch = (() => { const params = new URLSearchParams(search); params.delete('with'); params.delete('view'); const q = params.toString(); return q ? `?${q}` : ''; })();

  // /control, or an address naming a telescope that is gone: go to the one that will show, keeping the tab.
  if (requested !== activeId) return <Navigate to={`/control/${encodeURIComponent(activeId)}${search}`} replace />;

  if (companionId !== null) {
    const pair = { first: activeId, second: companionId };
    const imagesOnly = !asiairs.has(pair.first) && !asiairs.has(pair.second) && isPairImages(search);
    // A pane's pill for a DWARF leaves side by side for the DWARF's own page.
    const paneHref = (which: 'first' | 'second', chosen: string) => isDwarf(chosen)
      ? `/control/${encodeURIComponent(chosen)}`
      : pairHref(choosePaneTelescope(pair, which, chosen, allowSame), search, false);
    const paneSwitcher = (which: 'first' | 'second') => (
      <TelescopeSwitcher
        onDark
        isDark={isDark}
        scopes={scopes}
        activeId={pair[which]}
        search={search}
        hrefFor={chosen => paneHref(which, chosen)}
        pairLink={which === 'first' ? { to: `/control/${encodeURIComponent(activeId)}${singleSearch}`, label: t('telescopeControl.center.singleView') } : undefined}
      />
    );
    const pane = (which: 'first' | 'second') => asiairs.has(pair[which]) ? (
      <AsiairControl
        key={`${which}:${pair[which]}`}
        id={pair[which]}
        name={nameOf(pair[which])}
        leading={
          <TelescopeSwitcher
            onDark
            isDark={isDark}
            scopes={scopes}
            activeId={pair[which]}
            search={search}
            hrefFor={chosen => paneHref(which, chosen)}
          />
        }
      />
    ) : (
      <TelescopeControl
        key={`${which}:${pair[which]}`}
        id={pair[which]}
        compact
        imageOnly={imagesOnly}
        paneKey={`-${which}`}
        keyLanding={which === 'first'}
        leading={imagesOnly ? undefined : paneSwitcher(which)}
      />
    );
    if (imagesOnly) {
      return (
        <ImageOnlyPair exitTo={pairHref(pair, search, false)} label={t('telescopeControl.center.imageOnly')}>
          {pane('first')}
          {pane('second')}
        </ImageOnlyPair>
      );
    }
    // Below about 1200px two columns do not fit, so the panes stack and the page scrolls.
    return (
      <div className="relative grid items-start gap-4 min-[1200px]:grid-cols-2">
        {/* A hairline down the middle, so the two telescopes read as two columns. */}
        <div role="separator" aria-orientation="vertical" className={`pointer-events-none absolute inset-y-0 left-1/2 hidden w-px -translate-x-1/2 min-[1200px]:block ${isDark ? 'bg-slate-800' : 'bg-slate-300'}`} />
        {pane('first')}
        {pane('second')}
      </div>
    );
  }

  const companionToOffer = defaultCompanion(isDwarf(activeId) ? [] : liveScopes, activeId, allowSame);
  const pairLink = companionToOffer ? (() => {
    const pair = { first: activeId, second: companionToOffer };
    const label = t(companionToOffer === activeId ? 'telescopeControl.center.sideBySideTest' : 'telescopeControl.center.sideBySide');
    const menu = !asiairs.has(companionToOffer) ? [
      { to: pairHref(pair, singleSearch, false), label: t('telescopeControl.center.fullControls') },
      { to: pairHref(pair, singleSearch, true), label: t('telescopeControl.center.imageOnly') },
    ] : undefined;
    return { to: pairHref(pair, singleSearch, false), label, wideOnly: companionToOffer === activeId, menu };
  })() : undefined;
  const singleSwitcher = (
    <TelescopeSwitcher
      onDark
      isDark={isDark}
      scopes={scopes}
      activeId={activeId}
      search={singleSearch}
      pairLink={pairLink}
    />
  );
  if (isDwarf(activeId)) return <DwarfControl key={activeId} id={activeId} leading={singleSwitcher} />;
  if (asiairs.has(activeId)) {
    return (
      <AsiairControl
        key={activeId}
        id={activeId}
        name={nameOf(activeId)}
        leading={<TelescopeSwitcher onDark isDark={isDark} scopes={scopes} activeId={activeId} search={singleSearch} />}
      />
    );
  }
  return <TelescopeControl key={activeId} id={activeId} leading={singleSwitcher} />;
}

/** Side by side, image only: the two pictures fill the window, with just the exit button over them. */
function ImageOnlyPair({ exitTo, label, children }: { exitTo: string; label: string; children: ReactNode }) {
  const { t } = useTranslation('settings');
  const navigate = useNavigate();
  const exit = useRef<HTMLAnchorElement>(null);
  const viewer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    exit.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // An open tool or the enlarged picture handles Escape first.
      if ([...document.querySelectorAll('[role="dialog"]')].some(d => d !== viewer.current)) return;
      navigate(exitTo);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navigate, exitTo]);
  return (
    <div ref={viewer} role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-[60] flex flex-col bg-slate-950 text-slate-100">
      <div className="flex h-14 shrink-0 items-center justify-end px-4">
        <Link
          ref={exit}
          to={exitTo}
          title={t('telescopeControl.center.exitImageOnly')}
          className="inline-flex h-9 shrink-0 items-center gap-2 rounded-xl border border-white/15 bg-black/40 px-3 text-sm font-medium text-white backdrop-blur-sm transition hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/50"
        >
          <X className="h-4 w-4" aria-hidden="true" />
          {t('telescopeControl.center.exitImageOnly')}
        </Link>
      </div>
      <div className="relative grid min-h-0 flex-1 grid-cols-2 gap-3 px-3 pb-4 sm:gap-4 sm:px-4">
        <div role="separator" aria-orientation="vertical" className="pointer-events-none absolute inset-y-2 left-1/2 w-px -translate-x-1/2 bg-slate-800" />
        {children}
      </div>
    </div>
  );
}
