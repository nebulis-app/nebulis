/**
 * Events for plugins. Something happens in Nebulis (a night's files imported, a processed image
 * added, a picture plate-solved, a planned session's night over, a night ended); each plugin that listed that event in
 * its manifest, and whose scopes let it read what it is about, gets it: posted to `baseUrl + /events` (delivery.ts) or
 * read with `GET /plugins/me/events?after=<id>`. Both give the same `{ id, type, occurredAt, data }`.
 *
 * Payloads stay small, ids and dates: the plugin reads the rest through the API, with its scopes. Nothing about where
 * the user images is sent (a night is a date, never a place). An event is only stored when some plugin wants it, and
 * kept for a week, which is also how far back polling reaches.
 */
import db from '../db.js';
import { log } from '../logger.js';
import type { PluginScope } from './scopes.js';
import { listPlugins, type Plugin } from './store.js';

export const PLUGIN_EVENTS = ['session.imported', 'image.processed', 'image.solved', 'plan.completed', 'night.ended'] as const;
export type PluginEventType = (typeof PLUGIN_EVENTS)[number];

export interface PluginEventData {
  /** A night's files finished importing (one event per night that got new files). */
  /** `firstFiles`: the night had no files before this import. */
  'session.imported': { objectId: string; date: string; firstFiles: boolean };
  /** A processed image (or a project archive) was added to an object. */
  'image.processed': { imageId: string; objectId: string; date: string | null };
  /** Plate solving found where a picture points. */
  'image.solved': { objectId: string; path: string };
  /** The night of a planned session is over. */
  'plan.completed': { planId: number; objectId: string; date: string; skipped: boolean };
  /** An observing night ended (dawn at the active site). */
  'night.ended': { date: string };
}

/** The scope a plugin needs to receive each event; null for none (the event carries only a date). */
export const EVENT_SCOPE: Readonly<Record<PluginEventType, PluginScope | null>> = {
  'session.imported': 'library:read',
  'image.processed': 'library:read',
  'image.solved': 'library:read',
  'plan.completed': 'planner:read',
  'night.ended': null,
};

/** How long events are kept, and how far back a plugin can poll. */
export const EVENT_RETENTION_DAYS = 7;
/** At most this many events per poll. */
export const POLL_LIMIT_MAX = 200;

export function isPluginEvent(value: string): value is PluginEventType {
  return (PLUGIN_EVENTS as readonly string[]).includes(value);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS plugin_events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    type       TEXT NOT NULL,
    occurredAt TEXT NOT NULL,
    data       TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_plugin_events_occurred ON plugin_events(occurredAt);
`);

export interface PluginEvent<T extends PluginEventType = PluginEventType> {
  /** Unique and increasing: a plugin drops one it has seen, and polls with the last one it read. */
  id: string;
  type: T;
  occurredAt: string;
  data: PluginEventData[T];
}

interface EventRow { id: number; type: string; occurredAt: string; data: string }

const stmts = {
  insert: db.prepare<[string, string, string]>('INSERT INTO plugin_events (type, occurredAt, data) VALUES (?, ?, ?)'),
  enqueue: db.prepare<[number, string, number]>('INSERT OR IGNORE INTO plugin_deliveries (eventId, pluginId, attempts, nextAt) VALUES (?, ?, 0, ?)'),
  after: db.prepare<[number, number], EventRow>('SELECT * FROM plugin_events WHERE id > ? ORDER BY id LIMIT ?'),
  one: db.prepare<[number], EventRow>('SELECT * FROM plugin_events WHERE id = ?'),
  prune: db.prepare<[string]>('DELETE FROM plugin_events WHERE occurredAt < ?'),
  pruneDeliveries: db.prepare('DELETE FROM plugin_deliveries WHERE eventId NOT IN (SELECT id FROM plugin_events)'),
};

export function toEvent(row: EventRow): PluginEvent {
  return { id: String(row.id), type: row.type as PluginEventType, occurredAt: row.occurredAt, data: JSON.parse(row.data) as PluginEventData[PluginEventType] };
}

/** The events this plugin listed in its manifest that Nebulis knows. */
export function subscribedEvents(plugin: Pick<Plugin, 'manifest'>): PluginEventType[] {
  return [...new Set((plugin.manifest.events ?? []).filter(isPluginEvent))];
}

/** Whether this plugin gets this event: it asked for it, and its approved scopes cover it. */
export function wants(plugin: Pick<Plugin, 'manifest' | 'scopes'>, type: PluginEventType): boolean {
  if (!subscribedEvents(plugin).includes(type)) return false;
  const scope = EVENT_SCOPE[type];
  return scope === null || plugin.scopes.includes(scope);
}

/** Whether Nebulis posts this plugin's events, or leaves it to poll. */
export function postsEvents(plugin: Pick<Plugin, 'manifest'>): boolean {
  // A tool with no baseUrl has nowhere to be posted to: it reads its events (manifest.ts makes it say so).
  return plugin.manifest.eventDelivery !== 'poll' && !!plugin.manifest.baseUrl;
}

type Listener = () => void;
let onQueued: Listener | null = null;
/** delivery.ts asks to be told when something is queued, so it sends at once instead of at its next tick. */
export function onDeliveryQueued(listener: Listener | null): void {
  onQueued = listener;
}

let lastPrune = 0;
function pruneOld(now: number): void {
  if (now - lastPrune < 3_600_000) return;
  lastPrune = now;
  stmts.prune.run(new Date(now - EVENT_RETENTION_DAYS * 86_400_000).toISOString());
  stmts.pruneDeliveries.run();
}

/**
 * Records an event for the plugins that want it and queues its deliveries. Never throws: an import or a solve must not
 * fail because of a plugin. Returns the event, or null when no plugin wants it.
 */
export function emitPluginEvent<T extends PluginEventType>(type: T, data: PluginEventData[T], occurredAt = new Date()): PluginEvent<T> | null {
  try {
    const plugins = listPlugins().filter(p => p.status === 'active' && wants(p, type));
    if (plugins.length === 0) return null;
    const now = occurredAt.getTime();
    const event = db.transaction(() => {
      const id = Number(stmts.insert.run(type, occurredAt.toISOString(), JSON.stringify(data)).lastInsertRowid);
      for (const p of plugins) if (postsEvents(p)) stmts.enqueue.run(id, p.id, now);
      return { id: String(id), type, occurredAt: occurredAt.toISOString(), data };
    })();
    pruneOld(Date.now());
    onQueued?.();
    return event;
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err), type }, '[plugins] could not record an event');
    return null;
  }
}

/**
 * The events after `after` that this plugin may read, oldest first: what it would have been posted, in the same shape.
 * Events it does not want are skipped, so a page can hold fewer than `limit` while more follow: `next` is where to
 * carry on, and `more` says whether to.
 */
export function eventsFor(plugin: Pick<Plugin, 'manifest' | 'scopes'>, after: number, limit: number): { events: PluginEvent[]; next: string; more: boolean } {
  const max = Math.max(1, Math.min(limit, POLL_LIMIT_MAX));
  const events: PluginEvent[] = [];
  let cursor = Math.max(0, after);
  // Read in pages until enough wanted events are found or the end is reached.
  for (;;) {
    const rows = stmts.after.all(cursor, 500);
    for (const row of rows) {
      cursor = row.id;
      if (isPluginEvent(row.type) && wants(plugin, row.type)) {
        events.push(toEvent(row));
        if (events.length >= max) return { events, next: String(cursor), more: true };
      }
    }
    if (rows.length < 500) return { events, next: String(cursor), more: false };
  }
}

export function eventById(id: number): PluginEvent | null {
  const row = stmts.one.get(id);
  return row ? toEvent(row) : null;
}
