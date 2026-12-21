/**
 * Posting events to plugins. Each event a plugin wants is queued (events.ts) and posted here, off
 * the request that caused it, to `baseUrl + /events`, through the SSRF guard (ssrf.ts), within 10 s.
 *
 * - The body is the event, `{ id, type, occurredAt, data }`.
 * - `X-Nebulis-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`, keyed with the plugin's own secret.
 *   A plugin checks it, and refuses one older than five minutes (`verifySignature` does both, for plugins in Node).
 * - Not answered 2xx: tried again after 1 min, 5 min, 30 min, 2 h and 12 h, then given up and counted on the plugin.
 * - A plugin that keeps failing is left alone for a while (circuit breaker), so a dead plugin costs nothing.
 * - Order is not guaranteed: a plugin reads the current state back through the API.
 */
import { createHmac, timingSafeEqual } from 'crypto';
import db from '../db.js';
import { log } from '../logger.js';
import { eventById, onDeliveryQueued, wants, postsEvents, type PluginEvent } from './events.js';
import { postToPlugin, PluginFetchError } from './ssrf.js';
import { getPlugin, pluginSecret, recordDelivered, recordDeliveryFailure, type Plugin } from './store.js';

/** Waits before each retry; the first attempt is immediate. */
export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 12 * 3600_000] as const;
export const DELIVERY_TIMEOUT_MS = 10_000;
/** A signature older (or further in the future) than this is refused. */
export const SIGNATURE_TOLERANCE_S = 300;
/** Failures in a row that open a plugin's circuit, and how long it stays open. */
export const BREAKER_FAILURES = 5;
export const BREAKER_OPEN_MS = 10 * 60_000;
const BATCH = 50;
const TICK_MS = 15_000;

export function signPayload(secret: string, body: string, unixSeconds: number): string {
  const v1 = createHmac('sha256', secret).update(`${unixSeconds}.${body}`).digest('hex');
  return `t=${unixSeconds},v1=${v1}`;
}

/**
 * What a plugin does with `X-Nebulis-Signature`: the HMAC matches and the time is within five minutes of its clock.
 * Exported for tests and for plugins written in Node.
 */
export function verifySignature(secret: string, body: string, header: string | null | undefined, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(',').map(p => p.trim().split('=', 2) as [string, string]));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1 || Math.abs(nowSeconds - t) > SIGNATURE_TOLERANCE_S) return false;
  const expected = signPayload(secret, body, t).split('v1=')[1];
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(parts.v1, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The headers and body of one event's post. */
export function buildDelivery(event: PluginEvent, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): { body: string; headers: Record<string, string> } {
  const body = JSON.stringify({ id: event.id, type: event.type, occurredAt: event.occurredAt, data: event.data });
  return {
    body,
    headers: {
      'Content-Type': 'application/json',
      'X-Nebulis-Event': event.type,
      'X-Nebulis-Delivery': event.id,
      'X-Nebulis-Signature': signPayload(secret, body, nowSeconds),
    },
  };
}

export function eventsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/events`;
}

interface DueRow { eventId: number; pluginId: string; attempts: number }
const stmts = {
  due: db.prepare<[number, number], DueRow>('SELECT eventId, pluginId, attempts FROM plugin_deliveries WHERE nextAt <= ? ORDER BY nextAt, eventId LIMIT ?'),
  done: db.prepare<[number, string]>('DELETE FROM plugin_deliveries WHERE eventId = ? AND pluginId = ?'),
  retry: db.prepare<[number, number, number, string]>('UPDATE plugin_deliveries SET attempts = ?, nextAt = ? WHERE eventId = ? AND pluginId = ?'),
  pending: db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM plugin_deliveries WHERE pluginId = ?'),
};

/** Failures in a row, and until when a plugin is left alone. In memory: a restart gives every plugin a fresh start. */
const breakers = new Map<string, { failures: number; openUntil: number }>();

export function breakerState(pluginId: string, now = Date.now()): { failures: number; openUntil: string | null } {
  const b = breakers.get(pluginId);
  return { failures: b?.failures ?? 0, openUntil: b && b.openUntil > now ? new Date(b.openUntil).toISOString() : null };
}

export function pendingDeliveries(pluginId: string): number {
  return stmts.pending.get(pluginId)?.n ?? 0;
}

export type Poster = (url: string, body: string, headers: Record<string, string>, plugin: Plugin) => Promise<{ status: number }>;

const defaultPoster: Poster = (url, body, headers, plugin) =>
  postToPlugin(url, body, headers, { allowLocalNetwork: plugin.allowLocalNetwork, timeoutMs: DELIVERY_TIMEOUT_MS });

/** One attempt; returns the error, or null when the plugin answered 2xx. */
async function attempt(event: PluginEvent, plugin: Plugin, post: Poster, now: number): Promise<string | null> {
  const secret = pluginSecret(plugin.id);
  if (!secret) return 'No signing secret';
  if (!plugin.manifest.baseUrl) return 'The plugin has no baseUrl';
  const { body, headers } = buildDelivery(event, secret, Math.floor(now / 1000));
  try {
    const res = await post(eventsUrl(plugin.manifest.baseUrl), body, headers, plugin);
    return res.status >= 200 && res.status < 300 ? null : `The plugin answered ${res.status}`;
  } catch (err) {
    return err instanceof PluginFetchError || err instanceof Error ? err.message : String(err);
  }
}

/**
 * Sends what is due: each plugin's deliveries one after the other (a slow plugin holds up only itself), plugins side by
 * side. Exported for tests, which pass their own clock and poster. Returns how many attempts were made.
 */
export async function deliverDue(now = Date.now(), post: Poster = defaultPoster): Promise<number> {
  const due = stmts.due.all(now, BATCH);
  const byPlugin = new Map<string, DueRow[]>();
  for (const d of due) byPlugin.set(d.pluginId, [...(byPlugin.get(d.pluginId) ?? []), d]);
  let attempts = 0;
  await Promise.all([...byPlugin].map(async ([pluginId, rows]) => {
    for (const row of rows) {
      const plugin = getPlugin(pluginId);
      const event = eventById(row.eventId);
      // Gone, no longer wanted (scope taken back, event dropped from the manifest, switched to polling): not sent.
      if (!plugin || !event || !wants(plugin, event.type) || !postsEvents(plugin)) { stmts.done.run(row.eventId, pluginId); continue; }
      // Paused: kept until it is resumed (or the event expires).
      if (plugin.status !== 'active') continue;
      const breaker = breakers.get(pluginId);
      if (breaker && breaker.openUntil > now) {
        stmts.retry.run(row.attempts, breaker.openUntil, row.eventId, pluginId);
        continue;
      }
      attempts++;
      const error = await attempt(event, plugin, post, now);
      if (error === null) {
        stmts.done.run(row.eventId, pluginId);
        recordDelivered(pluginId);
        breakers.delete(pluginId);
        continue;
      }
      const tries = row.attempts + 1;
      const gaveUp = tries > RETRY_DELAYS_MS.length;
      if (gaveUp) stmts.done.run(row.eventId, pluginId);
      else stmts.retry.run(tries, now + RETRY_DELAYS_MS[tries - 1], row.eventId, pluginId);
      recordDeliveryFailure(pluginId, error, gaveUp);
      const failures = (breaker?.failures ?? 0) + 1;
      breakers.set(pluginId, { failures, openUntil: failures >= BREAKER_FAILURES ? now + BREAKER_OPEN_MS : 0 });
      if (failures === BREAKER_FAILURES) log.warn({ plugin: plugin.name, error }, '[plugins] %s keeps failing; its events wait %d min', plugin.name, BREAKER_OPEN_MS / 60_000);
      // After a failure the rest of this plugin's batch waits for the next tick.
      break;
    }
  }));
  return attempts;
}

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;
let again = false;

async function tick(): Promise<void> {
  if (running) { again = true; return; }
  running = true;
  try {
    do {
      again = false;
      await deliverDue();
    } while (again);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[plugins] event delivery failed');
  } finally {
    running = false;
  }
}

export function startPluginDelivery(): void {
  if (timer) return;
  onDeliveryQueued(() => { setImmediate(() => { void tick(); }); });
  timer = setInterval(() => { void tick(); }, TICK_MS);
  timer.unref();
  void tick();
}

export function stopPluginDelivery(): void {
  if (timer) clearInterval(timer);
  timer = null;
  onDeliveryQueued(null);
}

export function _resetPluginDeliveryForTests(): void {
  breakers.clear();
}
