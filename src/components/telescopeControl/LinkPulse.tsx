/**
 * The heartbeat in the control bar: "Connected" while the telescope answers, or an honest statement of how long ago it last did.
 *
 * "Online" elsewhere in the app means the telescope's address answers. This says more: the age of the last reading the server really got
 * from the telescope. While live the age is not shown (polling keeps it under a few seconds, so it only ever read "0s"); once the link
 * goes stale it counts up every second, so a page that has stopped hearing from it cannot look alive. The page keeps the last good
 * readings on screen while a poll fails, so without this a dead link would look the same as a quiet night.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tip } from '../ui/Tip';
import type { SeestarStatus } from '../../lib/api/seestarControl';

/** A reading older than this is no longer live. Status is asked for every 3 s, so this is several missed polls. */
const LIVE_WITHIN_MS = 12_000;

type LinkState = 'checking' | 'live' | 'stale' | 'offline';

interface Props {
  status: SeestarStatus | undefined;
  /** When the server last got a reading from the telescope, in ms, or null if this page has not heard from it. */
  lastHeardMs: number | null;
  /** Another pill already says the telescope is working (capturing), which says it is live. Only a link that is not live still shows. */
  hideWhenLive?: boolean;
}

function useNowMs(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

function linkStateOf(status: SeestarStatus | undefined, lastHeardMs: number | null, nowMs: number): LinkState {
  if (!status) return 'checking';
  if (!status.reachable) return 'offline';
  return lastHeardMs !== null && nowMs - lastHeardMs <= LIVE_WITHIN_MS ? 'live' : 'stale';
}

const TONE: Record<LinkState, string> = {
  checking: 'bg-white/10 text-white/70 ring-white/15',
  live: 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/40',
  stale: 'bg-amber-500/15 text-amber-200 ring-amber-400/40',
  offline: 'bg-red-500/15 text-red-200 ring-red-400/40',
};
const DOT: Record<LinkState, string> = { checking: 'bg-white/50', live: 'bg-emerald-400', stale: 'bg-amber-400', offline: 'bg-red-400' };

export function LinkPulse({ status, lastHeardMs, hideWhenLive = false }: Props) {
  const { t } = useTranslation('settings');
  const now = useNowMs(1000);
  const state = linkStateOf(status, lastHeardMs, now);
  const age = lastHeardMs === null ? null : ageText(now - lastHeardMs);
  if (state === 'live' && hideWhenLive) return null;
  // After Disconnect the server answers "reachable" without having asked the telescope, so there is no link to report on.
  if (status?.reachable && !status.mount.connected) return null;

  const label = state === 'checking'
    ? t('telescopeControl.link.checking')
    : state === 'live'
      ? t('telescopeControl.link.live')
      : state === 'stale'
        ? t('telescopeControl.link.stale', { age })
        : age === null ? t('telescopeControl.link.offline') : t('telescopeControl.link.offlineSince', { age });

  return (
    <Tip text={t(`telescopeControl.link.hint.${state}`)}>
      <span data-link={state} className={`inline-flex max-w-full items-center rounded-full px-2.5 py-1 xl:px-3 text-xs font-semibold tabular-nums ring-1 ring-inset ${state === 'live' ? 'gap-0 xl:gap-2' : 'gap-2'} ${TONE[state]}`}>
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          {state === 'live' && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />}
          <span className={`relative inline-flex h-2 w-2 rounded-full ${DOT[state]}`} />
        </span>
        <span className={`truncate ${state === 'live' ? 'sr-only xl:not-sr-only' : ''}`}>{label}</span>
      </span>
    </Tip>
  );
}
