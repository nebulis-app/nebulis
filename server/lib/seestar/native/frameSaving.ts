/**
 * Makes sure the telescope keeps its sub-frames before it starts imaging. A Seestar saves only its stacked picture unless "Save every frame"
 * (`stack.save_discrete_frame`) or "Save frames that pass" (`stack.save_discrete_ok_frame`) is on, and with both off a run leaves nothing
 * for the live mosaic, the frame review or a later restack to read. Seen on 2026-12-04: a mosaic ran with nothing to show.
 *
 * Either switch counts as saving: one the owner chose is left alone. With both off, "Save every frame" is turned on and read back, since
 * the firmware can accept a setting and not apply it. The check never stops the imaging: a telescope that refuses is logged and reported
 * on the Storage card, and the run goes on. The switch for the check is `keepFramesSaved` in the Storage settings, on by default.
 */
import type { ScopeLink } from '../scopeLink.js';
import { log } from '../../logger.js';
import { readSettings, setSettings } from './commands.js';
import { getScopeSyncConfig } from '../scopeSyncConfig.js';
import { getProfileById } from '../../telescopes.js';
import { logEvent } from '../../systemLog.js';

/** What was about to start. */
export type FrameSavingBefore = 'plan' | 'mosaic' | 'run';

/**
 * `alreadyOn`: the telescope was saving frames. `turnedOn`: it was not, and now is. `failed`: it was not, and could not be turned on (or
 * the settings could not be read). `skipped`: the check is switched off.
 */
export type FrameSavingOutcome = 'alreadyOn' | 'turnedOn' | 'failed' | 'skipped';

export interface FrameSavingCheck {
  at: string;
  before: FrameSavingBefore;
  outcome: FrameSavingOutcome;
  /** The firmware's own words for a failure; null otherwise. */
  detail: string | null;
}

const lastChecks = new Map<string, FrameSavingCheck>();

/** The last check for this telescope since the server started, or null. */
export const lastFrameSavingCheck = (telescopeId: string): FrameSavingCheck | null => lastChecks.get(telescopeId) ?? null;

export function resetFrameSavingChecks(): void {
  lastChecks.clear();
}

interface SavingFlags { all: boolean | null; passing: boolean | null }

/** The two switches from a `get_setting` reply; null where the firmware does not report one. */
export function savingFlags(result: unknown): SavingFlags {
  const stack = typeof result === 'object' && result !== null ? (result as { stack?: unknown }).stack : undefined;
  const read = (key: string): boolean | null => {
    if (typeof stack !== 'object' || stack === null) return null;
    const value = (stack as Record<string, unknown>)[key];
    return typeof value === 'boolean' ? value : null;
  };
  return { all: read('save_discrete_frame'), passing: read('save_discrete_ok_frame') };
}

const isSaving = (flags: SavingFlags): boolean => flags.all === true || flags.passing === true;

export interface FrameSavingDeps {
  enabled: (telescopeId: string) => boolean;
  read: (link: ScopeLink) => Promise<unknown>;
  turnOn: (link: ScopeLink) => Promise<unknown>;
  now: () => Date;
  /** Writes a System Log entry: only a change Nebulis made, or one it could not make. */
  systemLog: (telescopeId: string, check: FrameSavingCheck) => void;
}

/** The System Log line for a check that changed something or failed. Rendered again in the reader's language from `event` + `metadata`. */
function writeSystemLog(telescopeId: string, check: FrameSavingCheck): void {
  const name = getProfileById(telescopeId)?.name ?? telescopeId;
  const failed = check.outcome === 'failed';
  logEvent({
    category: 'telescope',
    event: failed ? 'frame_saving_failed' : 'frame_saving_turned_on',
    level: failed ? 'warning' : 'info',
    message: failed
      ? `Could not turn on "Save every frame" on ${name} before the ${check.before}: ${check.detail ?? 'no reason given'}. Its sub-frames may not be saved.`
      : `Turned on "Save every frame" on ${name} before the ${check.before}, so its sub-frames are saved.`,
    metadata: { telescopeId, telescopeName: name, before: check.before, ...(check.detail ? { error: check.detail } : {}) },
  });
}

const defaultDeps: FrameSavingDeps = {
  enabled: id => getScopeSyncConfig(id).keepFramesSaved,
  read: async link => (await readSettings(link)).result,
  turnOn: link => setSettings(link, { 'stack.save_discrete_frame': true }),
  now: () => new Date(),
  systemLog: writeSystemLog,
};

/**
 * Checks, and if needed turns on, the telescope's frame saving. Never throws: the imaging goes on whatever happens here. Call it after the
 * imaging's own checks pass and before it is sent, while the telescope is still idle (it refuses setting changes while it stacks).
 */
export async function ensureFramesSaved(
  telescopeId: string,
  link: ScopeLink,
  before: FrameSavingBefore,
  deps: FrameSavingDeps = defaultDeps,
): Promise<FrameSavingCheck> {
  const record = (outcome: FrameSavingOutcome, detail: string | null = null): FrameSavingCheck => {
    const check: FrameSavingCheck = { at: deps.now().toISOString(), before, outcome, detail };
    lastChecks.set(telescopeId, check);
    if (outcome === 'turnedOn' || outcome === 'failed') deps.systemLog(telescopeId, check);
    return check;
  };
  if (!deps.enabled(telescopeId)) {
    log.info({ telescopeId, before }, '[frame-saving] check is off; the telescope\'s frame saving was not checked');
    return record('skipped');
  }
  try {
    const flags = savingFlags(await deps.read(link));
    if (isSaving(flags)) {
      log.info({ telescopeId, before, flags }, '[frame-saving] the telescope already saves its frames');
      return record('alreadyOn');
    }
    await deps.turnOn(link);
    const after = savingFlags(await deps.read(link));
    if (after.all === true) {
      log.info({ telescopeId, before }, '[frame-saving] turned on "Save every frame" on the telescope before imaging');
      return record('turnedOn');
    }
    const detail = 'The telescope accepted the change but still reports "Save every frame" off.';
    log.warn({ telescopeId, before, after }, `[frame-saving] ${detail}`);
    return record('failed', detail);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    log.warn({ telescopeId, before, err: detail }, '[frame-saving] could not check or turn on the telescope\'s frame saving');
    return record('failed', detail);
  }
}
