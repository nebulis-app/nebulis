/**
 * The control center page. Routes: /control (the telescope used last) and /control/:id.
 *
 * It owns which telescope is showing: the switcher across the top changes the address, and the whole control center below is
 * rebuilt for that telescope, so nothing from one carries over to another. Seestars have a control center, and a DWARF 3 a page with
 * the shooting schedule it holds (DwarfControl), so only they are listed. With none set up, the page says how to add one.
 */
import { useEffect } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Telescope } from 'lucide-react';
import { useTheme } from '../hooks/useTheme';
import { getAllTelescopeStatus, listTelescopes } from '../lib/api/telescopes';
import { isScheduleDwarfKind, isSeestarKind } from '../lib/telescopePresets';
import { choosePaneTelescope, defaultCompanion, pairHref, pickCompanion, pickTelescope, readRemembered, remember } from '../lib/controlTelescope';
import { TelescopeControl } from './TelescopeControl';
import { DwarfControl } from './DwarfControl';
import { TelescopeSwitcher } from '../components/telescopeControl/TelescopeSwitcher';
import { buttonClasses } from '../components/telescopeControl/styles';

export function ControlCenter() {
  const { id: requested } = useParams();
  const { search } = useLocation();
  const { t } = useTranslation('settings');
  const { isDark } = useTheme();

  const { data: telescopes, isPending } = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });
  // The same query the header's online pill makes, so this adds no request.
  const { data: statuses = [] } = useQuery({
    queryKey: ['telescope-status-all'],
    queryFn: getAllTelescopeStatus,
    refetchInterval: 30_000,
    staleTime: 25_000,
  });

  const scopes = (telescopes ?? [])
    .filter(p => (isSeestarKind(p.kind) || isScheduleDwarfKind(p.kind)) && !p.archivedAt)
    .map(p => ({ id: p.id, name: p.name, color: p.color, model: p.model, online: statuses.find(s => s.id === p.id)?.online ?? null }));
  // The same telescope in both panes is for trying the layout with one telescope. It is allowed only in development and tests.
  const allowSame = import.meta.env.DEV;
  const activeId = pickTelescope(scopes, requested ?? null, readRemembered());
  // A DWARF has its own page; the rest of the control center is a Seestar's.
  const isDwarf = (scopeId: string) => (telescopes ?? []).some(p => p.id === scopeId && isScheduleDwarfKind(p.kind));

  useEffect(() => {
    if (activeId) remember(activeId);
  }, [activeId]);

  if (isPending) return <div aria-busy="true" className="min-h-[40vh]" />;

  if (activeId === null) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center gap-4 py-16 text-center">
        <Telescope className="h-10 w-10 text-accent-500" aria-hidden="true" />
        <h1 className="font-display text-xl font-semibold">{t('telescopeControl.center.emptyTitle')}</h1>
        <p className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('telescopeControl.center.emptyBody')}</p>
        <Link to="/settings?tab=hardware" className={buttonClasses(isDark, 'accent')}>{t('telescopeControl.center.emptyButton')}</Link>
      </div>
    );
  }

  const companionId = pickCompanion(scopes, activeId, new URLSearchParams(search).get('with'), allowSame);
  const singleSearch = (() => { const params = new URLSearchParams(search); params.delete('with'); const q = params.toString(); return q ? `?${q}` : ''; })();

  // /control, or an address naming a telescope that is gone: go to the one that will show, keeping the tab.
  if (requested !== activeId) return <Navigate to={`/control/${encodeURIComponent(activeId)}${search}`} replace />;

  if (companionId !== null) {
    const pair = { first: activeId, second: companionId };
    const pane = (which: 'first' | 'second') => {
      const switcher = (
        <TelescopeSwitcher
          onDark
          isDark={isDark}
          scopes={scopes}
          activeId={pair[which]}
          search={search}
          hrefFor={chosen => pairHref(choosePaneTelescope(pair, which, chosen, allowSame), search)}
          pairLink={which === 'first' ? { to: `/control/${encodeURIComponent(activeId)}${singleSearch}`, label: t('telescopeControl.center.singleView') } : undefined}
        />
      );
      return isDwarf(pair[which])
        ? <DwarfControl key={`${which}:${pair[which]}`} id={pair[which]} leading={switcher} />
        : <TelescopeControl key={`${which}:${pair[which]}`} id={pair[which]} compact paneKey={`-${which}`} keyLanding={which === 'first'} leading={switcher} />;
    };
    // Below about 1200px two columns do not fit, so the panes stack and the page scrolls.
    return <div className="grid items-start gap-4 min-[1200px]:grid-cols-2">{pane('first')}{pane('second')}</div>;
  }

  const companionToOffer = defaultCompanion(scopes, activeId, allowSame);
  const switcher = (
    <TelescopeSwitcher
      onDark
      isDark={isDark}
      scopes={scopes}
      activeId={activeId}
      search={search}
      pairLink={companionToOffer ? { to: pairHref({ first: activeId, second: companionToOffer }, search), label: t(companionToOffer === activeId ? 'telescopeControl.center.sideBySideTest' : 'telescopeControl.center.sideBySide'), wideOnly: companionToOffer === activeId } : undefined}
    />
  );
  return isDwarf(activeId)
    ? <DwarfControl key={activeId} id={activeId} leading={switcher} />
    : <TelescopeControl key={activeId} id={activeId} leading={switcher} />;
}
