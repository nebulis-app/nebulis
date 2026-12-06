import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { GoToTarget } from './MountPanel';
import { NativeImaging } from './NativeImaging';
import { useTonightsBlocks } from '../../hooks/useTonightsBlocks';
import { TonightsPlan } from './TonightsPlan';
import { SkyLauncher } from './SkyLauncher';
import { Tip } from '../ui/Tip';
import { TAB_ACTIVE } from '../filters/selection';
import { setUiSetting } from '../../lib/uiSettings';

interface Props {
  isDark: boolean;
  /** Telescope profile id. */
  id: string;
  /** Names the folder on the telescope when the Go to boxes hold no catalog pick: what the telescope is pointing at. */
  targetName: string | null;
  /** The position in the Go to boxes, if valid. The telescope aims at it. */
  goTo: GoToTarget | null;
  /** The viewer is an admin, so the controls are theirs. */
  isAdmin: boolean;
  /** The Seestar app key is imported, which telescope plans need. */
  keyPresent: boolean;
  /** The telescope is connected and can be commanded. */
  usable: boolean;
  /** The Aim step's body: the search, position and Go to. It reports the position back through `goTo`. */
  aim: ReactNode;
  /** The Best right now list. It is given a function that returns the card to its One target view once a pick is made. */
  renderBest: (done: () => void) => ReactNode;
  /** Told which tab is showing, so the page can leave out what that tab already says. */
  onModeChange?: (mode: 'target' | 'best' | 'sky' | 'plan') => void;
  /** Narrowband target (LP filter helps), broadband target (it does not), or unknown. */
  recommendedLp?: boolean | null;
  /** Asked before a telescope run starts, so a run already going can be stopped instead of colliding with it. */
  onBeforeStart?: () => Promise<boolean>;
  /** Opens the sky view, handing it a function that returns this card to its One target view once a target is picked. Without it the Sky tab is not offered. */
  onOpenSky?: (backToTarget: () => void) => void;
  /** The telescope is running a plan of its own. The card opens on it, since that is what the telescope is doing. */
  planRunning?: boolean;
}

/**
 * The mission card: the target and one Start button, or tonight's plan. Imaging is always the telescope's own pipeline now:
 * it goes to the target, centers, focuses if asked, stacks and saves its files, so there is no method switch and no capture form here.
 */
export function CapturePanel({ isDark, id, targetName, goTo, isAdmin, keyPresent, usable, aim, renderBest, recommendedLp = null, onBeforeStart, onOpenSky, planRunning = false, onModeChange }: Props) {
  const { t } = useTranslation('settings');
  // Until a tab is picked, the card shows the plan while the telescope runs one and the target form otherwise.
  const [picked, setMode] = useState<'target' | 'best' | 'sky' | 'plan' | null>(null);
  // Once a night, when tonight has a plan that has not been sent, the card opens on it. Decided once the plan is known and kept for this visit,
  // so the card does not jump to the target form when the night is marked as seen.
  const tonight = useTonightsBlocks(keyPresent);
  const [openOnPlan, setOpenOnPlan] = useState<boolean | null>(null);
  if (openOnPlan === null && !tonight.isPending && tonight.nightStart !== null) {
    let seen = false;
    try { seen = localStorage.getItem(`nebulis_control_plan_seen_${id}`) === tonight.nightStart; } catch { /* no storage: it opens on the plan every visit */ }
    setOpenOnPlan(keyPresent && tonight.blocks.length > 0 && !seen);
  }
  const mode = picked ?? (planRunning || openOnPlan === true ? 'plan' : 'target');
  useEffect(() => {
    if (mode !== 'plan' || openOnPlan !== true || tonight.nightStart === null) return;
    try { setUiSetting(`nebulis_control_plan_seen_${id}`, tonight.nightStart); } catch { /* not remembered */ }
  }, [mode, openOnPlan, id, tonight.nightStart]);
  useEffect(() => { onModeChange?.(mode); }, [mode, onModeChange]);
  const modes = onOpenSky ? (['target', 'best', 'sky', 'plan'] as const) : (['target', 'best', 'plan'] as const);
  const m = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.mission.${key}`, values);
  const line = isDark ? 'border-slate-800' : 'border-slate-200';

  // The card keeps its whole height while the column can drop other cards to make room (useFitColumn); only when none is left does it
  // shrink and scroll inside.
  return (
    <section className={`overflow-hidden rounded-2xl border xl:flex xl:min-h-[20rem] xl:shrink-0 xl:flex-col xl:[[data-fit-exhausted]_&]:shrink ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`} aria-label={m('title')}>
      <div className={`border-b px-3 ${line}`}>
        {/* Short names so four tabs fit the column at any width; the full name is the tooltip. Underline tabs, as on the bar above and on Explore. */}
        <div role="group" aria-label={m('mode.label')} className="flex min-w-0 items-center gap-1">
          {modes.map(option => {
            const active = mode === option;
            return (
              <Tip key={option} below text={option === 'sky' ? t('telescopeControl.skyLauncher.title') : m(`mode.${option}`)} className="flex min-w-0 flex-1">
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMode(option)}
                  className={`font-display -mb-px w-full whitespace-nowrap border-b-2 px-1.5 py-2.5 text-xs font-medium transition-colors sm:px-2 sm:text-sm ${
                    active
                      ? TAB_ACTIVE
                      : `border-transparent ${isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-800'}`
                  }`}
                >
                  {m(option === 'sky' ? 'mode.sky' : `mode.short.${option}`)}
                </button>
              </Tip>
            );
          })}
        </div>
      </div>

      {/* The tabs stay put and the content scrolls inside the card, so the card keeps its frame when the window is short. */}
      <div className="thin-scrollbar xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
      {mode === 'best' && renderBest(() => setMode('target'))}

      {mode === 'sky' && onOpenSky && <SkyLauncher isDark={isDark} onLaunch={() => onOpenSky(() => setMode('target'))} />}

      {mode === 'plan' && <TonightsPlan isDark={isDark} isAdmin={isAdmin} telescopeId={id} keyPresent={keyPresent} />}

      {mode === 'target' && (
        <NativeImaging
          isDark={isDark}
          id={id}
          goTo={goTo}
          targetName={targetName}
          isAdmin={isAdmin}
          otherBusy={false}
          usable={usable}
          aim={aim}
          recommendedLp={recommendedLp}
          onBeforeStart={onBeforeStart}
        />
      )}
      </div>
    </section>
  );
}
