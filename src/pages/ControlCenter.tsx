/**
 * The control center page. Routes: /control (the telescope used last) and /control/:id.
 *
 * It owns which telescope is showing: the switcher across the top changes the address, and the whole control center below is
 * rebuilt for that telescope, so nothing from one carries over to another. Seestars have a control center; an ASIAIR has a
 * read-only view of its night (AsiairControl), its own app keeping the controls; a DWARF 3 has a page with the shooting schedule
 * it holds (DwarfControl). With none set up, the page says how to add one; a non-admin whose only device is an ASIAIR is told to
 * ask an admin.
 */
import { Fragment, useEffect } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Telescope } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { getAllTelescopeStatus, listTelescopes } from '../lib/api/telescopes';
import { isAsiairKind, isScheduleDwarfKind, isSeestarKind } from '../lib/telescopePresets';
import { choosePaneTelescope, defaultCompanion, pairHref, pickCompanion, pickTelescope, readRemembered, remember } from '../lib/controlTelescope';
import { TelescopeControl } from './TelescopeControl';
import { AsiairControl } from '../components/telescopeControl/AsiairControl';
import { DwarfControl } from './DwarfControl';
import { TelescopeSwitcher } from '../components/telescopeControl/TelescopeSwitcher';
import { buttonClasses } from '../components/telescopeControl/styles';
import { useAuth } from '../contexts/AuthContext';
import { QueryFailure } from '../components/ui/QueryFailure';
import { failedQueries } from '../lib/failedQuery';

// Product names, the same in every language.
const DEVICES = [
  { name: 'Seestar', body: 'telescopeControl.center.emptySeestar' },
  { name: 'ASIAIR', body: 'telescopeControl.center.emptyAsiair' },
  { name: 'DWARF 3', body: 'telescopeControl.center.emptyDwarf' },
] as const;

export function ControlCenter() {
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
  const singleSearch = (() => { const params = new URLSearchParams(search); params.delete('with'); const q = params.toString(); return q ? `?${q}` : ''; })();

  // /control, or an address naming a telescope that is gone: go to the one that will show, keeping the tab.
  if (requested !== activeId) return <Navigate to={`/control/${encodeURIComponent(activeId)}${search}`} replace />;

  if (companionId !== null) {
    const pair = { first: activeId, second: companionId };
    // A pane's pill for a DWARF leaves side by side for the DWARF's own page.
    const paneHref = (which: 'first' | 'second', chosen: string) => isDwarf(chosen)
      ? `/control/${encodeURIComponent(chosen)}`
      : pairHref(choosePaneTelescope(pair, which, chosen, allowSame), search);
    const pairSwitcher = (which: 'first' | 'second') => (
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
        paneKey={`-${which}`}
        keyLanding={which === 'first'}
        leading={pairSwitcher(which)}
      />
    );
    // Below about 1200px two columns do not fit, so the panes stack and the page scrolls.
    return <div className="grid items-start gap-4 min-[1200px]:grid-cols-2">{pane('first')}{pane('second')}</div>;
  }

  const companionToOffer = defaultCompanion(isDwarf(activeId) ? [] : liveScopes, activeId, allowSame);
  const singleSwitcher = (
    <TelescopeSwitcher
      onDark
      isDark={isDark}
      scopes={scopes}
      activeId={activeId}
      search={singleSearch}
      pairLink={companionToOffer ? { to: pairHref({ first: activeId, second: companionToOffer }, search), label: t(companionToOffer === activeId ? 'telescopeControl.center.sideBySideTest' : 'telescopeControl.center.sideBySide'), wideOnly: companionToOffer === activeId } : undefined}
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
