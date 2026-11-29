/**
 * The automatic dew heater: while a run or plan is going, it checks the forecast for the site every five minutes and switches the
 * telescope's dew heater. What counts as dew risk is in `dewHeaterLogic.ts`; the rules and numbers are in the dew heater design notes.
 *
 * It is careful about whose heater it is. One already on when the guard starts is left alone, always. If the telescope later reports a
 * state the guard did not set, the person flipped the switch and the guard stops acting for the rest of the run. At the end it turns off
 * a heater it turned on and nobody touched. It ends with the run (or plan), after 15 minutes with nothing running, so a focus guard's
 * stop and restart does not end it. It needs no page open.
 */
import type { ScopeLink } from './scopeLink.js';
import { forecastHours } from '../forecastHours.js';
import { getActiveSite } from '../observingSites.js';
import { log } from '../logger.js';
import { setDewHeater } from './scopeControl.js';
import { getTelemetry, heaterOnFromTelemetry } from './telemetry.js';
import { nativeImagingState } from './native/imagingService.js';
import { readRunningPlan } from './native/planHandoff.js';
import { getDewHeaterConfig } from './dewHeaterConfig.js';
import { decideHeater, type DewReason } from './dewHeaterLogic.js';

export type DewHeaterMode = 'run' | 'plan';
/** `manual`: the person flipped the switch. `alreadyOn`: it was on when the guard started, so the guard never switches it. */
export type DewHeaterPhase = 'off' | 'watching' | 'manual' | 'alreadyOn';
export type DewHeaterWarning = 'noWeather' | 'commandFailed' | 'batteryLow';

export interface DewHeaterState {
  enabled: boolean;
  mode: DewHeaterMode;
  phase: DewHeaterPhase;
  heaterOn: boolean | null;
  /** The guard switched the heater on and nobody has touched it since. */
  ownedByGuard: boolean;
  /** Degrees between the optics and the dew point, from the forecast. */
  marginC: number | null;
  powerPercent: number | null;
  reason: DewReason | null;
  warning: DewHeaterWarning | null;
  lastCheckAt: string | null;
}

const OFF: DewHeaterState = {
  enabled: false, mode: 'run', phase: 'off', heaterOn: null, ownedByGuard: false, marginC: null, powerPercent: null, reason: null, warning: null, lastCheckAt: null,
};

/** Timings the tests could shorten. */
export const dewTiming = { tickMs: 300_000, idleEndMs: 15 * 60_000 };

/** Plan states that mean the plan is not going and will not start by itself. */
const PLAN_IDLE_STATES = new Set(['complete', 'fail', 'cancel', 'stopped']);
/** Plan states that are final, so the plan is over even if its planned end has not come. */
const PLAN_DONE_STATES = new Set(['complete', 'fail']);

/** Reasons that mean the heat is still wanted, so the power tier follows the margin. */
const NEEDS_HEAT = new Set<DewReason>(['margin', 'humidity', 'lookAhead']);

const states = new Map<string, DewHeaterState>();
/** A guard is current while its token is the telescope's token; a stop or a new guard retires the older one. */
const tokens = new Map<string, number>();
/** The link of each telescope's guard, kept so a stop (which has only the id) can switch the heater off. */
const links = new Map<string, ScopeLink>();
/** The current guard of each telescope, so a new start can take over a heater the old one owns. */
const contexts = new Map<string, Context>();

export const dewHeaterState = (id: string): DewHeaterState => states.get(id) ?? OFF;

function update(id: string, change: Partial<DewHeaterState>): void {
  states.set(id, { ...dewHeaterState(id), ...change });
}

const sleep = (ms: number): Promise<void> => new Promise(resolve => { const t = setTimeout(resolve, ms); t.unref(); });

interface Context {
  id: string;
  link: ScopeLink;
  token: number;
  mode: DewHeaterMode;
  /** A plan's planned end, ms. A plan sent for later reports a state the guard cannot tell from "over", so it counts as going until then. */
  until: number | null;
  first: boolean;
  /** The heater state at the last look, after anything the guard set. A different state at the next look is the person's doing. */
  lastSeen: boolean | null;
  onSince: number | null;
  /** When the run was first seen not running, ms. Null while it runs. */
  idleSince: number | null;
}

const alive = (ctx: Context): boolean => tokens.get(ctx.id) === ctx.token;

export function startDewHeater(id: string, link: ScopeLink, mode: DewHeaterMode = 'run', until: number | null = null): DewHeaterState {
  // A run that ended by itself leaves its guard in the idle window. A new run starting the guard again takes over a heater the old one
  // owns, rather than finding it on and treating it as the person's.
  const previous = dewHeaterState(id);
  const old = contexts.get(id);
  const carry = previous.enabled && previous.ownedByGuard && old ? old : null;
  const token = (tokens.get(id) ?? 0) + 1;
  tokens.set(id, token);
  links.set(id, link);
  states.set(id, carry
    ? { ...OFF, enabled: true, mode, phase: 'watching', heaterOn: true, ownedByGuard: true, powerPercent: previous.powerPercent }
    : { ...OFF, enabled: true, mode, phase: 'watching' });
  const ctx: Context = { id, link, token, mode, until, first: carry === null, lastSeen: carry ? true : null, onSince: carry?.onSince ?? null, idleSince: null };
  contexts.set(id, ctx);
  void watch(ctx);
  return dewHeaterState(id);
}

/**
 * Ends the guard and turns off a heater it turned on and nobody touched. The run itself is not touched. `switchOff` false only ends it,
 * for Disconnect, which means nothing more is sent to the telescope.
 */
export async function stopDewHeater(id: string, switchOff = true): Promise<DewHeaterState> {
  tokens.set(id, (tokens.get(id) ?? 0) + 1);
  const was = dewHeaterState(id);
  states.set(id, { ...was, enabled: false, phase: 'off', warning: null });
  if (switchOff && was.enabled && was.ownedByGuard) await turnOff(id);
  return dewHeaterState(id);
}

/** For tests. */
export function resetDewHeaters(): void {
  for (const id of tokens.keys()) tokens.set(id, (tokens.get(id) ?? 0) + 1);
  states.clear();
  links.clear();
  contexts.clear();
}

async function turnOff(id: string): Promise<void> {
  const link = links.get(id);
  if (!link) return;
  try {
    await setDewHeater(link, false, 100);
    update(id, { heaterOn: false, ownedByGuard: false, powerPercent: null });
  } catch (err) {
    log.warn({ id, err: err instanceof Error ? err.message : String(err) }, '[dew-heater] could not switch the heater off');
    // The guard is gone but the heater it owns may still be on: say so, since nothing will retry.
    update(id, { warning: 'commandFailed' });
  }
}

async function isWorking(ctx: Context): Promise<boolean> {
  if (nativeImagingState(ctx.id).running) return true;
  if (ctx.mode !== 'plan') return false;
  try {
    const held = await readRunningPlan(ctx.link);
    if (held !== null && PLAN_DONE_STATES.has(held.state ?? '')) return false;
    // The telescope does not say clearly what a plan waiting for its start reports, so the planned end decides until then.
    if (ctx.until !== null && Date.now() < ctx.until) return true;
    return held !== null && !PLAN_IDLE_STATES.has(held.state ?? '');
  } catch {
    // Cannot tell: count it as going rather than end a guard on one bad read.
    return true;
  }
}

async function watch(ctx: Context): Promise<void> {
  while (alive(ctx)) {
    try {
      await check(ctx);
    } catch (err) {
      log.warn({ id: ctx.id, err: err instanceof Error ? err.message : String(err) }, '[dew-heater] check failed');
    }
    if (!alive(ctx)) return;
    await sleep(dewTiming.tickMs);
  }
}

async function check(ctx: Context): Promise<void> {
  const { id } = ctx;
  // Idle time counts from the first look that finds nothing running, before the telescope is read, so a telescope that has gone quiet
  // ends the guard instead of leaving it polling for good.
  const now = Date.now();
  if (await isWorking(ctx)) ctx.idleSince = null;
  else ctx.idleSince ??= now;
  if (!alive(ctx)) return;
  if (ctx.idleSince !== null && now - ctx.idleSince >= dewTiming.idleEndMs) { await stopDewHeater(id); return; }

  const t = await getTelemetry(ctx.link, true).catch(() => null);
  if (!alive(ctx) || !t) return;
  const heaterOn = heaterOnFromTelemetry(t);
  if (heaterOn === null) return;
  update(id, { lastCheckAt: new Date().toISOString(), heaterOn, warning: null });

  const previous = ctx.lastSeen;
  ctx.lastSeen = heaterOn;
  if (ctx.first) {
    ctx.first = false;
    if (heaterOn) { update(id, { phase: 'alreadyOn', ownedByGuard: false }); return; }
  } else if (previous !== null && heaterOn !== previous && dewHeaterState(id).phase === 'watching') {
    // A state the guard did not set: the person flipped the switch, whether or not the guard had acted yet.
    update(id, { phase: 'manual', ownedByGuard: false });
  }
  if (dewHeaterState(id).phase !== 'watching') return;

  const owned = dewHeaterState(id).ownedByGuard;
  const config = getDewHeaterConfig(id);
  const battery = t.power.batteryPercent;
  if (battery !== null && battery < config.batteryFloorPercent && t.power.charging !== true) {
    update(id, { warning: 'batteryLow' });
    if (owned && heaterOn) await apply(ctx, false, 100);
    return;
  }

  const site = getActiveSite();
  const hours = site.latitude == null || site.longitude == null ? null : await forecastHours(site.latitude, site.longitude).catch(() => null);
  if (!alive(ctx)) return;
  const decision = hours ? decideHeater({ now: Date.now(), hours, heaterOn, onSince: ctx.onSince, thresholds: config }) : null;
  if (!decision) { update(id, { warning: 'noWeather' }); return; }
  update(id, { marginC: decision.marginC, reason: decision.reason });

  if (decision.action === 'on' && !heaterOn) await apply(ctx, true, decision.power);
  else if (decision.action === 'off' && owned) await apply(ctx, false, 100);
  else if (heaterOn && owned && NEEDS_HEAT.has(decision.reason) && decision.power !== dewHeaterState(id).powerPercent) await apply(ctx, true, decision.power);
}

async function apply(ctx: Context, on: boolean, power: number): Promise<void> {
  const { id } = ctx;
  const wasOn = dewHeaterState(id).heaterOn === true;
  try {
    await setDewHeater(ctx.link, on, power);
  } catch (err) {
    log.warn({ id, err: err instanceof Error ? err.message : String(err) }, '[dew-heater] switching the heater failed');
    if (alive(ctx)) update(id, { warning: 'commandFailed' });
    return;
  }
  if (!alive(ctx)) {
    // A Stop, a new guard or a Disconnect landed while the command was in flight. The stop saw a heater that was not the guard's yet and
    // sent nothing, so a heater this command switched on would stay on with no guard. Switch it off here.
    if (on) await setDewHeater(ctx.link, false, 100).catch(() => undefined);
    return;
  }
  ctx.lastSeen = on;
  if (on && !wasOn) ctx.onSince = Date.now();
  if (!on) ctx.onSince = null;
  update(id, { heaterOn: on, ownedByGuard: on, powerPercent: on ? power : null });
}
