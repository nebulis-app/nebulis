/**
 * The bar across the top of a Seestar's control center: which telescope, which tab, what it is doing, and the two commands that belong
 * to the whole page (connect or disconnect, and Stop). It is one slim row where that fits and wraps where it does not, so Stop is never
 * pushed off the screen, and it stays in view while the page scrolls. The figures for the run are in the session card and the mount's position in its panel, so neither is repeated here.
 */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { OctagonX, Plug, Unplug } from 'lucide-react';
import { Tip } from '../ui/Tip';
import { ConfirmModal } from '../ConfirmModal';
import { LinkPulse } from './LinkPulse';
import { useTheme } from '../../hooks/useTheme';
import type { NowImaging, SeestarStatus } from '../../lib/api/seestarControl';
import type { ScopeStage } from '../../lib/scopeStage';
import { ControlZoneNote } from './ControlClock';

interface Props {
  /** Side by side with a second telescope: the bar scrolls with the page instead of staying in view. */
  compact?: boolean;
  name: string;
  status: SeestarStatus | undefined;
  /** What the telescope is imaging, when known. */
  target: NowImaging | undefined;
  /** Whether the viewer may send commands and the telescope can be reached. */
  canControl: boolean;
  busy: boolean;
  stopping: boolean;
  /** May ask an unreachable telescope again (an admin). */
  canRetry?: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  /** The telescope is working, so Disconnect asks first. */
  confirmDisconnect?: boolean;
  onStop: () => void;
  /** False where neither Connect nor Stop all can work, such as on the connection key screen. */
  commands?: boolean;
  /** The row of telescopes. */
  leading?: ReactNode;
  /** The Operate / Instruments / Setup tabs. */
  tabs?: ReactNode;
  /** The telescope's own stack is running, which it may not show in its files yet. */
  stacking?: { target: string | null } | null;
  /** A warning or error takes the place of the status pill. It covers nothing and needs no closing. */
  notice?: ReactNode;
  /** Errors and warnings dismissed or standing, waiting behind a bell, and the list they open. */
  noticeControls?: ReactNode;
  /** The button that reopens the "About Control" popup. */
  help?: ReactNode;
  /** When the server last got a reading from the telescope (ms), or null if this page has not heard from it. */
  lastHeardMs?: number | null;
  /** A step the telescope reports as working (focusing, going to a target, solving). It outranks capturing. */
  stage?: ScopeStage | null;
}

type Activity = 'unreachable' | 'disconnected' | 'slewing' | 'solving' | 'focusing' | 'darks' | 'parked' | 'capturing' | 'exposing' | 'tracking' | 'idle';

/** What the telescope is doing, most telling first: capturing beats tracking, and a slew beats everything that follows it. */
function activityOf(status: SeestarStatus | undefined, target: NowImaging | undefined, stacking: boolean, stage: ScopeStage | null): Activity | null {
  if (!status) return null;
  if (!status.reachable) return 'unreachable';
  if (!status.mount.connected) return 'disconnected';
  if (status.mount.slewing) return 'slewing';
  // What the scope says it is doing now beats the recent frames that still count as imaging.
  if (stage) return stage;
  if (status.mount.atPark) return 'parked';
  if (target?.imaging || stacking) return 'capturing';
  if (status.camera.state === 2) return 'exposing';
  return status.mount.tracking ? 'tracking' : 'idle';
}

/** States where the telescope is doing something. Their pill says it is answering, so the link pill stays quiet while it is live. */
const WORKING: ReadonlySet<Activity> = new Set<Activity>(['capturing', 'exposing', 'slewing', 'solving', 'focusing', 'darks']);

const PILL_TONE: Record<Activity, string> = {
  unreachable: 'bg-red-500/15 text-red-200 ring-red-400/30',
  disconnected: 'bg-amber-500/15 text-amber-200 ring-amber-400/30',
  slewing: 'bg-sky-500/15 text-sky-200 ring-sky-400/30',
  solving: 'bg-sky-500/15 text-sky-200 ring-sky-400/30',
  focusing: 'bg-sky-500/15 text-sky-200 ring-sky-400/30',
  darks: 'bg-sky-500/15 text-sky-200 ring-sky-400/30',
  parked: 'bg-white/10 text-white/70 ring-white/15',
  capturing: 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/30',
  exposing: 'bg-emerald-500/15 text-emerald-200 ring-emerald-400/30',
  tracking: 'bg-white/10 text-white/80 ring-white/15',
  idle: 'bg-white/10 text-slate-400 ring-white/15',
};

const DOT_TONE: Record<Activity, string> = {
  unreachable: 'bg-red-400', disconnected: 'bg-amber-400', slewing: 'bg-sky-400', solving: 'bg-sky-400', focusing: 'bg-sky-400', darks: 'bg-sky-400', parked: 'bg-white/50',
  capturing: 'bg-emerald-400', exposing: 'bg-emerald-400', tracking: 'bg-white/60', idle: 'bg-white/40',
};

/** The bar is dark in every theme, so the fills are light-on-dark and ignore the page theme. */
const GROUP = 'inline-flex items-stretch overflow-hidden rounded-xl border border-white/15 bg-black/30 backdrop-blur-sm';
const SEGMENT = 'inline-flex h-full shrink-0 items-center whitespace-nowrap justify-center gap-2 px-3.5 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-40';
const CONNECT = `${SEGMENT} bg-accent-500/20 text-accent-200 hover:bg-accent-500/30`;
const STOP = `${SEGMENT} text-red-300 hover:bg-red-500/20 hover:text-red-200`;
const DISCONNECT = `${SEGMENT} rounded-xl border border-white/15 bg-black/30 text-white/75 backdrop-blur-sm hover:bg-white/10 hover:text-white`;

export function ControlBar({ name, status, target, canControl, busy, stopping, onConnect, onDisconnect, onStop, leading, tabs, stacking = null, notice = null, noticeControls = null, help = null, lastHeardMs = null, stage = null, compact = false, confirmDisconnect = false, commands = true, canRetry = false }: Props) {
  const { t } = useTranslation('settings');
  const [asking, setAsking] = useState(false);
  const { isDark } = useTheme();
  const connected = status?.mount.connected === true;
  // An unreachable telescope can still be asked again: the same Connect call, which reads it afresh.
  const unreachable = status?.reachable === false;
  const activity = activityOf(status, target, stacking !== null, stage);

  const stateLabel = !status
    ? t('telescopeControl.status.checking')
    : !status.reachable
      ? t('telescopeControl.status.unreachable')
      : connected
        ? t('telescopeControl.status.connected')
        : t('telescopeControl.status.disconnected');

  // Asked to stop and not confirmed yet: "Capturing" would say the request was ignored.
  const activityText = activity === null
    ? null
    : stopping
    ? t('telescopeControl.imagePrompt.stopping')
    : activity === 'capturing'
      ? t('telescopeControl.state.capturing')
        : t(`telescopeControl.state.${activity}`);

  return (
    // The sticky layer takes the page's own surface (translucent, like the nav) so content scrolling under it stays out of the way. It sits outside
    // `hero-soft`, whose color mirroring would turn the light theme's page color dark.
    <div className={compact ? 'relative z-30' : `relative z-30 lg:sticky lg:top-[calc(var(--control-nav-height)+0.25rem)] lg:backdrop-blur-sm ${isDark ? 'lg:bg-slate-950/85' : 'lg:bg-slate-50/85'}`}>
    <section aria-label={t('telescopeControl.bar.label')} className="hero-soft hero-flat">
      <div className="relative flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
        <h1 className="sr-only">{name}</h1>
        <p role="status" className="sr-only">{stateLabel}</p>
        {leading}
        {tabs}
        <div className={`relative ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-2 ${compact ? '' : 'xl:gap-x-3'}`}>
          <ControlZoneNote className="text-slate-400" />
          {noticeControls}
          {help}
          {/* An unreachable telescope already has its notice pill; a second red "Not responding" would say the same thing twice. */}
          {!(unreachable && notice) && <LinkPulse status={status} lastHeardMs={lastHeardMs} hideWhenLive={!notice && activity !== null && WORKING.has(activity)} />}
          {/* "Tracking" is the Mount card's own chip; saying it twice in two places was noise, so the bar names the other states. */}
          {!notice && activity && activity !== 'unreachable' && activity !== 'tracking' && activityText && (
            <span title={t('telescopeControl.status.unverifiedHint')} className={`inline-flex min-w-0 max-w-full items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 xl:px-3 ring-inset ${PILL_TONE[activity]}`}>
              <span className={`h-2 w-2 shrink-0 rounded-full ${DOT_TONE[activity]} ${activity === 'capturing' || activity === 'exposing' || activity === 'slewing' || activity === 'solving' || activity === 'focusing' || activity === 'darks' ? 'animate-pulse' : ''}`} aria-hidden="true" />
              <span className="truncate">{activityText}</span>
            </span>
          )}
          {/* Disconnect is neutral and in its own frame, away from the emergency button, so the two are never confused. */}
          {connected && (
            <Tip text={t('telescopeControl.disconnectHint')}>
              <button
                type="button"
                disabled={!canControl || busy}
                onClick={() => (confirmDisconnect ? setAsking(true) : onDisconnect())}
                className={DISCONNECT}
              >
                <Unplug className="h-4 w-4" aria-hidden="true" />
                {/* A narrow desktop window has little room beside the tabs, so the word gives way there to spare the bar a second row. */}
                <span className="lg:max-xl:sr-only">{t('telescopeControl.disconnect')}</span>
              </button>
            </Tip>
          )}
          {asking && (
            <ConfirmModal
              title={t('telescopeControl.disconnectTitle')}
              message={t('telescopeControl.disconnectConfirm')}
              confirmLabel={t('telescopeControl.disconnect')}
              onConfirm={() => { setAsking(false); onDisconnect(); }}
              onCancel={() => setAsking(false)}
            />
          )}
          {commands && (
            <div className={GROUP} role="group" aria-label={name}>
              {!connected && (
                <>
                  <button type="button" disabled={!(unreachable ? canRetry : canControl) || busy} onClick={onConnect} className={CONNECT}>
                    <Plug className="h-4 w-4" aria-hidden="true" />
                    {busy ? t('telescopeControl.connecting') : t(unreachable ? 'telescopeControl.retry' : 'telescopeControl.connect')}
                  </button>
                  <span className="w-px self-stretch bg-white/15" aria-hidden="true" />
                </>
              )}
              <Tip text={t('telescopeControl.bar.stopHint')}>
                <button type="button" disabled={!canControl || !connected || stopping} onClick={onStop} className={STOP}>
                  <OctagonX className="h-4 w-4" aria-hidden="true" />
                  {t('telescopeControl.bar.stopAll')}
                </button>
              </Tip>
            </div>
          )}
        </div>
      </div>
    </section>
    </div>
  );
}
