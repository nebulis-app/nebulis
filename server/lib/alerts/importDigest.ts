/**
 * One summary for the imports Nebulis starts by itself.
 *
 * A telescope that images all night is imported from every few minutes, and each of those imports used to be an alert of its own. For people
 * (phones, ntfy, Discord, Slack) they are now added up and sent once: when a check finds nothing more to copy, or two hours after the last
 * file when the telescope was switched off, and never between 20:00 and 07:00 at the site. So a night is one message in the morning.
 * Webhooks still get every import at once, because a script wants the event and not the summary. A manual import or a failed one never
 * comes through here (library/importHistory.ts).
 *
 * What is waiting is kept in the database, so a restart in the night does not lose it.
 */
import { activeSiteTimeZone } from '../siteTimeZone.js';
import { localParts } from '../timezone.js';
import { log } from '../logger.js';
import { countListeners, dispatchAlert } from './delivery.js';
import { getAlertState, setAlertState } from './store.js';
import type { ImportAlertData } from './types.js';

const STATE_KEY = 'import.pending';
const QUIET_FROM_HOUR = 20;
const QUIET_UNTIL_HOUR = 7;
const SETTLED_MS = 2 * 3_600_000;
const RETRY_MS = 15 * 60_000;
const MAX_ATTEMPTS = 3;

export interface PendingImport {
  data: ImportAlertData;
  lastFileAt: string;
  /** A later check found nothing more to copy. */
  quiet: boolean;
  /** Times this summary was sent and nobody could be reached. */
  attempts: number;
  /** Not before this, after a failed attempt. */
  retryAt?: string;
}

type Pending = Record<string, PendingImport>;

let interval: ReturnType<typeof setInterval> | null = null;
let running = false;
/** The summary going out right now: files that arrive meanwhile must not join it, or they would be removed with it. */
let sendingKey: string | null = null;

const readPending = (): Pending => getAlertState<Pending>(STATE_KEY) ?? {};

/** What was already waiting with `add` counted in. */
function merge(into: ImportAlertData | undefined, add: ImportAlertData): ImportAlertData {
  if (!into) return add;
  const objects = new Map(into.objects.map(o => [o.objectId, o]));
  for (const o of add.objects) objects.set(o.objectId, { ...o, isNew: o.isNew || (objects.get(o.objectId)?.isNew ?? false) });
  const sessions = new Map([...into.sessions, ...add.sessions].map(s => [`${s.objectId}|${s.date}`, s]));
  return { ...add, newFiles: into.newFiles + add.newFiles, objects: [...objects.values()], sessions: [...sessions.values()] };
}

/** An import Nebulis started brought new files. */
export function noteAutomaticImport(data: ImportAlertData, now: Date): void {
  const pending = readPending();
  let key = JSON.stringify([data.source, data.telescopeName]);
  if (key === sendingKey) key = JSON.stringify([data.source, data.telescopeName, 'next']);
  pending[key] = { data: merge(pending[key]?.data, data), lastFileAt: now.toISOString(), quiet: false, attempts: 0 };
  setAlertState(STATE_KEY, pending);
}

/** A check Nebulis started found nothing new on this telescope. */
export function noteQuietCheck(telescopeName: string | null): void {
  const pending = readPending();
  let changed = false;
  for (const entry of Object.values(pending)) {
    if (entry.data.telescopeName !== telescopeName || entry.quiet) continue;
    entry.quiet = true;
    changed = true;
  }
  if (changed) setAlertState(STATE_KEY, pending);
}

export function digestDue(p: PendingImport, now: Date, timeZone: string): boolean {
  const { hour } = localParts(now, timeZone);
  if (hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR) return false;
  if (p.retryAt && now.getTime() < Date.parse(p.retryAt)) return false;
  return p.quiet || now.getTime() >= Date.parse(p.lastFileAt) + SETTLED_MS;
}

/** Sends every summary that is due. Returns how many reached someone. */
export async function runImportDigest(now: Date): Promise<number> {
  const timeZone = activeSiteTimeZone();
  let sent = 0;
  for (const [key, entry] of Object.entries(readPending())) {
    if (!digestDue(entry, now, timeZone)) continue;
    const attempts = entry.attempts + 1;
    // Saved first: if the server stops while sending, the summary is tried again, and not for ever.
    setAlertState(STATE_KEY, { ...readPending(), [key]: { ...entry, attempts, retryAt: new Date(now.getTime() + RETRY_MS).toISOString() } });
    const listeners = countListeners('import.finished', 'people');
    let failures = 0;
    sendingKey = key;
    try {
      failures = await dispatchAlert({ type: 'import.finished', occurredAt: now.toISOString(), data: entry.data }, 'people');
    } finally {
      sendingKey = null;
    }
    const reached = failures < listeners;
    if (reached) sent++;
    if (!reached && listeners > 0 && attempts < MAX_ATTEMPTS) continue;
    if (!reached && listeners > 0) log.warn({ telescope: entry.data.telescopeName, attempts }, '[alerts] import summary given up: no destination could be reached');
    const rest = readPending();
    delete rest[key];
    setAlertState(STATE_KEY, rest);
  }
  return sent;
}

async function tick(): Promise<void> {
  if (running) return;
  running = true;
  try {
    await runImportDigest(new Date());
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[alerts] import summary failed');
  } finally {
    running = false;
  }
}

export function startImportDigestScheduler(): void {
  stopImportDigestScheduler();
  interval = setInterval(() => { void tick(); }, 60_000);
}

export function stopImportDigestScheduler(): void {
  if (interval) clearInterval(interval);
  interval = null;
}
