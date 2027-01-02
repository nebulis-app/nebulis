/**
 * Sending an alert to a channel.
 *
 * Each channel kind gets the request shape its receiver expects:
 *   - webhook: JSON `{ event, title, message, occurredAt, data }`, signed with
 *     HMAC-SHA256 in `X-Nebulis-Signature: sha256=<hex>` when a secret is set,
 *     for Home Assistant, n8n, a script of your own…
 *   - ntfy: the text as the body, the title and tags as query parameters (the
 *     query form works for non-ASCII titles, which headers do not).
 *   - discord / slack: their incoming-webhook JSON (`content` / `text`).
 *
 * Delivery never throws into the caller: an import or a scheduler tick must
 * not fail because a phone was offline. Each attempt's outcome is stored on
 * the channel (lastSentAt / lastStatus / lastError) for the settings page.
 */
import { createHash, createHmac } from 'crypto';
import { listSites } from '../observingSites.js';
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { localDateKey } from '../timezone.js';
import { log } from '../logger.js';
import { formatAlert, type AlertFormatOptions, type AlertMessage } from './messages.js';
import { alertCategory, isMuted, muteKey } from './mute.js';
import { getSettingsData } from '../telescopes.js';
import {
  deleteAlertDevice, getAlertConfig, listAlertChannels, listAlertDevices, recordDeliveryResult, recordDeviceResult,
} from './store.js';
import type { AlertChannel, AlertDetails, AlertDevice, AlertEvent } from './types.js';

const TIMEOUT_MS = 10_000;
const DISCORD_MAX = 2000;
const SLACK_MAX = 3000;
let retryDelayMs = 5_000;

/** Tests shorten the wait before the single retry. */
export function _setRetryDelayForTests(ms: number): void {
  retryDelayMs = ms;
}

export interface AlertRequest {
  url: string;
  headers: Record<string, string>;
  body: string;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

export function signBody(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

/** The HTTP request for one channel. Pure, so the shapes are unit-tested. */
export function buildAlertRequest(channel: AlertChannel, event: AlertEvent, message: AlertMessage): AlertRequest {
  switch (channel.kind) {
    case 'ntfy': {
      const url = new URL(channel.url);
      url.searchParams.set('title', message.title);
      if (message.tags.length > 0) url.searchParams.set('tags', message.tags.join(','));
      if (message.url) url.searchParams.set('click', message.url);
      return { url: url.toString(), headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: message.body };
    }
    case 'discord': {
      const text = [`**${message.title}**`, message.body, message.url].filter(Boolean).join('\n');
      return {
        url: channel.url,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: clip(text, DISCORD_MAX), username: 'Nebulis' }),
      };
    }
    case 'slack': {
      const text = [`*${message.title}*`, message.body, message.url].filter(Boolean).join('\n');
      return {
        url: channel.url,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: clip(text, SLACK_MAX) }),
      };
    }
    case 'webhook': {
      const body = JSON.stringify({
        source: 'nebulis',
        event: event.type,
        title: message.title,
        message: message.body,
        url: message.url,
        occurredAt: event.occurredAt,
        data: event.data,
      });
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'Nebulis-Alerts',
        'X-Nebulis-Event': event.type,
      };
      if (channel.secret) headers['X-Nebulis-Signature'] = signBody(channel.secret, body);
      return { url: channel.url, headers, body };
    }
  }
}

export interface DeliveryResult {
  ok: boolean;
  status: number | null;
  error: string | null;
}

async function attempt(req: AlertRequest): Promise<DeliveryResult> {
  try {
    const res = await fetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: req.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
    if (res.ok) return { ok: true, status: res.status, error: null };
    const text = (await res.text().catch(() => '')).trim();
    return { ok: false, status: res.status, error: `HTTP ${res.status}${text ? `: ${clip(text, 200)}` : ''}` };
  } catch (err) {
    const msg = err instanceof Error ? (err.name === 'TimeoutError' ? 'timed out' : err.message) : String(err);
    return { ok: false, status: null, error: msg };
  }
}

/** One destination's choices about the clear-night lines, and the units the person reads temperatures and distances in. */
function formatOptions(details: AlertDetails, phone: boolean): AlertFormatOptions {
  return {
    details,
    phone,
    // A phone says which clock it reads; a channel has no such setting and keeps 24 hours.
    clock24: details.clock24,
    showSite: listSites().length > 1,
    temperatureUnit: getSettingsData().temperatureUnit === 'celsius' ? 'celsius' : 'fahrenheit',
    // Distances follow the wind speed unit, as on the web (src/lib/distance.ts).
    distanceUnit: getSettingsData().windSpeedUnit === 'kmh' ? 'km' : 'mi',
  };
}

/** Send one event to one channel: one retry on a network error or a 5xx,
 *  none on a 4xx (a wrong URL or token won't fix itself). */
export async function sendToChannel(channel: AlertChannel, event: AlertEvent): Promise<DeliveryResult> {
  let req: AlertRequest;
  try {
    req = buildAlertRequest(channel, event, formatAlert(event, getAlertConfig().language, formatOptions(channel.details, false)));
  } catch (err) {
    const result = { ok: false, status: null, error: err instanceof Error ? err.message : String(err) };
    recordDeliveryResult(channel.id, false, result.error);
    return result;
  }
  let result = await attempt(req);
  if (!result.ok && (result.status === null || result.status >= 500)) {
    await new Promise(r => setTimeout(r, retryDelayMs));
    result = await attempt(req);
  }
  recordDeliveryResult(channel.id, result.ok, result.error);
  if (!result.ok) {
    log.warn({ channel: channel.name, kind: channel.kind, event: event.type, error: result.error }, '[alerts] delivery failed');
  }
  return result;
}

// ─── iPhones, through the push relay ────────────────────────────────────────

const DEFAULT_RELAY_URL = 'https://push.nebulis.app';

/**
 * Where phone alerts are sent. The Nebulis relay holds the Apple push key that cannot ship inside software people
 * host themselves; `NEBULIS_PUSH_RELAY_URL` points at a relay of your own instead. Only https (or http on this
 * machine, for development): a token and a credential must not cross a network in the clear.
 */
export function pushRelayUrl(): string {
  const raw = (process.env.NEBULIS_PUSH_RELAY_URL ?? '').trim();
  if (raw) {
    try {
      const u = new URL(raw);
      const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]';
      if (u.protocol === 'https:' || (u.protocol === 'http:' && local)) return raw.replace(/\/+$/, '');
    } catch { /* fall through to the default */ }
    log.warn('[alerts] NEBULIS_PUSH_RELAY_URL is not a usable https URL; using the default relay');
  }
  return DEFAULT_RELAY_URL;
}

/** How long Apple keeps trying while the phone is off: a clear-night notice is stale by morning. */
const DEVICE_TTL_SECONDS: Record<AlertEvent['type'], number> = {
  'night.clear': 4 * 3600,
  'night.dew': 3 * 3600,
  // A stall is news for the next hour or so; by morning it is old.
  'imaging.stalled': 2 * 3600,
  // Space left is news while the run goes on.
  'storage.low': 2 * 3600,
  'battery.low': 2 * 3600,
  'frames.dropping': 2 * 3600,
  'clouds.arriving': 2 * 3600,
  'night.watchdog': 2 * 3600,
  'asiair.trouble': 2 * 3600,
  // Library news: still worth reading the next morning.
  'goal.reached': 12 * 3600,
  'night.poor': 12 * 3600,
  // About tonight's imaging, so stale once the night has begun.
  'goal.close': 4 * 3600,
  'calibration.missing': 4 * 3600,
  // Days of notice: still worth reading the next morning.
  'calibration.expiring': 24 * 3600,
  'import.finished': 12 * 3600,
  'import.failed': 12 * 3600,
  'update.available': 24 * 3600,
  // A pass alert is worthless once the pass is over.
  'iss.pass': 15 * 60,
  'iss.transit': 2 * 3600,
  test: 300,
};

/** Where a tap lands for the events that need nothing from the alert to say it. */
const DEVICE_LINKS: Partial<Record<AlertEvent['type'], string>> = {
  'night.clear': 'nebulis://sky',
  'night.dew': 'nebulis://sky',
  'imaging.stalled': 'nebulis://control',
  'frames.dropping': 'nebulis://control',
  'clouds.arriving': 'nebulis://control',
  'storage.low': 'nebulis://control',
  'battery.low': 'nebulis://control',
  'asiair.trouble': 'nebulis://library',
  'import.failed': 'nebulis://settings',
  'goal.close': 'nebulis://planner',
  'calibration.missing': 'nebulis://library',
  'calibration.expiring': 'nebulis://library',
  'update.available': 'nebulis://settings',
  'iss.pass': 'nebulis://sky',
  'iss.transit': 'nebulis://sky',
};

/** The push relay's limit (workers/push-relay/src/validate.ts). */
const MAX_LINK_LENGTH = 200;

/** An object's page, and with a night, that night. Apps that predate this open the Library. */
function objectLink(objectId: string, night?: string): string {
  const link = `nebulis://library?object=${encodeURIComponent(objectId)}${night ? `&night=${night}` : ''}`;
  // The relay refuses a longer link and the whole alert with it, which a long non-Latin name can reach.
  return link.length <= MAX_LINK_LENGTH ? link : 'nebulis://library';
}

/** Where tapping the notification lands in the app. */
export function alertLink(event: AlertEvent, details: AlertDetails): string | undefined {
  switch (event.type) {
    case 'night.watchdog':
    case 'night.poor':
      return objectLink(event.data.objectId, event.data.night);
    case 'goal.reached':
      return objectLink(event.data.objectId);
    case 'import.finished': {
      const [only, more] = event.data.objects;
      return only && !more ? objectLink(only.objectId) : 'nebulis://library';
    }
    // With the plan line on, a tap opens the planner, so the line's "tap to plan" is true.
    case 'night.clear':
      return details.plan ? 'nebulis://planner' : DEVICE_LINKS[event.type];
    default:
      return DEVICE_LINKS[event.type];
  }
}

export type AlertLevel = 'passive' | 'active' | 'time-sensitive';

/**
 * How hard an alert may interrupt an iPhone. Urgent means something can still be saved by acting now; it only
 * breaks through a Focus when the person allowed that. News that loses nothing by waiting makes no sound.
 */
export function alertLevel(event: AlertEvent, allowTimeSensitive: boolean): AlertLevel {
  const urgent: AlertLevel = allowTimeSensitive ? 'time-sensitive' : 'active';
  switch (event.type) {
    case 'night.poor':
    case 'update.available':
      return 'passive';
    case 'night.watchdog':
    case 'asiair.trouble':
      return event.data.kind === 'recovered' ? 'passive' : urgent;
    case 'imaging.stalled':
    case 'storage.low':
    case 'battery.low':
      return urgent;
    // Dew with a heater already on, or none reported, is a heads-up.
    case 'night.dew':
      return event.data.heaterOffOn ? urgent : 'active';
    default:
      return 'active';
  }
}

/** What an alert is about, for the types where two at once are both worth keeping. Null: a newer one replaces the older. */
function alertSubject(event: AlertEvent): (string | null)[] | null {
  switch (event.type) {
    // The kind is left out on purpose: "back to normal" takes the place of its warning.
    case 'night.watchdog': return [event.data.objectId, event.data.night, event.data.problem];
    case 'asiair.trouble': return [event.data.telescopeId, event.data.night, event.data.trouble];
    case 'night.poor': return [event.data.objectId, event.data.night];
    case 'goal.reached': return [event.data.objectId];
    case 'imaging.stalled':
    case 'frames.dropping': return [event.data.telescopeName, event.data.target];
    case 'storage.low':
    case 'battery.low':
    case 'clouds.arriving': return [event.data.telescopeName];
    case 'import.finished':
    case 'import.failed':
      return [event.data.source, event.data.telescopeName, localDateKey(new Date(event.occurredAt), activeSiteTimeZone())];
    default: return null;
  }
}

/** The place an alert takes on the phone: one with the same slot replaces it. Hashed, because the relay takes only short plain ids. */
export function alertSlot(event: AlertEvent): string {
  const subject = alertSubject(event);
  if (!subject) return event.type;
  return `${event.type}:${createHash('sha256').update(JSON.stringify(subject)).digest('hex').slice(0, 16)}`;
}

/** The relay request for one phone. Pure, so the shape is unit-tested. */
export function buildDeviceRequest(device: AlertDevice, event: AlertEvent, message: AlertMessage): AlertRequest {
  const body: Record<string, unknown> = {
    platform: device.platform,
    token: device.token,
    env: device.apnsEnv,
    credential: device.credential,
    title: clip(message.title, 100),
    body: clip(message.body, 300),
    threadId: event.type,
    collapseId: alertSlot(event),
    ttlSeconds: DEVICE_TTL_SECONDS[event.type],
  };
  const link = message.deepLink ?? alertLink(event, device.details);
  if (link) body.link = link;
  // "active" is what a phone does with no level, so it is left out.
  const level = alertLevel(event, device.details.timeSensitive);
  if (level !== 'active') body.level = level;
  const category = alertCategory(event);
  if (category) {
    body.category = category;
    body.muteKey = muteKey(event);
  }
  return { url: `${pushRelayUrl()}/v1/push`, headers: { 'Content-Type': 'application/json', 'User-Agent': 'Nebulis-Alerts' }, body: JSON.stringify(body) };
}

function describeRelayFailure(status: number | null, error: string | null): string {
  switch (status) {
    case 403: return 'The phone needs to register again: open Nebulis on it.';
    case 410: return 'The phone no longer accepts notifications from Nebulis.';
    case 429: return 'The push relay is busy. Try again in a minute.';
    case 502: return 'The push relay could not reach Apple.';
    case 503: return 'Apple is not accepting pushes right now.';
    default: return status === null ? (error ?? 'Could not reach the push relay.') : `The push relay answered ${status}.`;
  }
}

async function relayAttempt(req: AlertRequest): Promise<DeliveryResult> {
  try {
    const res = await fetch(req.url, { method: 'POST', headers: req.headers, body: req.body, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    if (res.ok) return { ok: true, status: res.status, error: null };
    return { ok: false, status: res.status, error: describeRelayFailure(res.status, null) };
  } catch (err) {
    const msg = err instanceof Error ? (err.name === 'TimeoutError' ? 'The push relay timed out.' : err.message) : String(err);
    return { ok: false, status: null, error: describeRelayFailure(null, msg) };
  }
}

/**
 * Send one event to one phone. Like a channel: one retry on a network error, a busy relay or a 5xx, none on a 4xx.
 * A 410 means Apple has dropped the token (the app was removed, or alerts were turned off on the phone), so the
 * phone is forgotten here; it comes back by registering again.
 */
export async function sendToDevice(device: AlertDevice, event: AlertEvent, { evenIfMuted = false } = {}): Promise<DeliveryResult> {
  // The person asked not to hear about this tonight: that is a delivery done, not one that failed.
  if (!evenIfMuted && isMuted(device.id, event, new Date())) return { ok: true, status: null, error: null };
  const lang = device.language ?? getAlertConfig().language;
  const req = buildDeviceRequest(device, event, formatAlert(event, lang, formatOptions(device.details, true)));
  let result = await relayAttempt(req);
  if (!result.ok && (result.status === null || result.status === 429 || result.status >= 500)) {
    await new Promise(r => setTimeout(r, retryDelayMs));
    result = await relayAttempt(req);
  }
  if (result.status === 410) {
    deleteAlertDevice(device.id);
    log.info({ device: device.name }, '[alerts] phone no longer registered with Apple; removed');
    return result;
  }
  recordDeviceResult(device.id, result.ok, result.error);
  if (!result.ok) log.warn({ device: device.name, event: event.type, error: result.error }, '[alerts] phone delivery failed');
  return result;
}

/** Who an event goes to: everyone, scripts only (webhooks), or people only (phones, ntfy, Discord and Slack). */
export type AlertAudience = 'all' | 'webhooks' | 'people';

function listeners(type: AlertEvent['type'], audience: AlertAudience): { channels: AlertChannel[]; devices: AlertDevice[] } {
  if (type === 'test') return { channels: [], devices: [] };
  return {
    channels: listAlertChannels().filter(c => c.enabled && c.url && c.events.includes(type)
      && (audience === 'all' || (c.kind === 'webhook') === (audience === 'webhooks'))),
    devices: audience === 'webhooks' ? [] : listAlertDevices().filter(d => d.enabled && d.events.includes(type)),
  };
}

export function countListeners(type: AlertEvent['type'], audience: AlertAudience): number {
  const { channels, devices } = listeners(type, audience);
  return channels.length + devices.length;
}

/**
 * Send an event to every enabled destination subscribed to it. Resolves, with the number that could not be reached, once all
 * attempts are done; callers that must not wait (an import finishing) just don't await it.
 */
export async function dispatchAlert(event: AlertEvent, audience: AlertAudience = 'all'): Promise<number> {
  const { channels, devices } = listeners(event.type, audience);
  const results = await Promise.allSettled([...channels.map(c => sendToChannel(c, event)), ...devices.map(d => sendToDevice(d, event))]);
  return results.filter(r => r.status === 'rejected' || !r.value.ok).length;
}

/** Fire-and-forget form for hooks in hot paths. */
export function emitAlert(event: AlertEvent, audience: AlertAudience = 'all'): void {
  dispatchAlert(event, audience).catch(err =>
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] dispatch failed'));
}
