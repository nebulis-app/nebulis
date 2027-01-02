/**
 * Resolves where the library (the user's imported images, FITS, and
 * sub-frames) lives. By default this is `{DATA_DIR}/library`, but the user can
 * relocate it to another volume (a USB or external drive) via Settings →
 * Storage. Only the library moves; the database, secrets, thumbnails, and logs
 * always stay on the local data directory.
 *
 * The configured path lives in appSettings.libraryPath (empty = default), so
 * no restart is needed: callers read getLibraryDir() at runtime and the cache
 * is refreshed when the path changes.
 *
 * A marker file (`.nebulis-library.json`) is written at the library root with
 * a stable libraryId that is also stored locally. On reconnect we match the
 * marker to this install, so a drive that mounts at the same path but holds
 * different (or no) data is never mistaken for our library. This mirrors the
 * `.nebulis.dat` identity file telescopes write (see deviceIdentity.ts).
 *
 * The library can also be relocated to a network share (UNC/SMB) instead of a
 * local path — see `libraryNetwork.ts` for the platform-specific connect and
 * path-resolution logic (Windows `net use`, macOS `mount_smbfs`; not supported
 * on Linux/Docker, where a host-level CIFS mount should be used as a regular
 * local location instead). `appSettings.libraryLocationType` selects between
 * the two; the network columns hold host/share/credentials (password sealed
 * via secretBox, matching telescopeTransports.password).
 *
 * Import note: this module imports db (and paths for DATA_DIR). paths.ts does
 * NOT import this module, so there is no cycle.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import db from './db.js';
import { DATA_DIR, LIBRARY_DIR_OVERRIDE } from './paths.js';
import { encrypt, decrypt } from './crypto/secretBox.js';
import {
  type NetworkLibraryConfig,
  resolveNetworkLibraryPath,
  connectNetworkLibrary,
  isNetworkLibraryMounted,
  disconnectNetworkLibrary,
  invalidateNetworkLibraryReachability,
} from './libraryNetwork.js';
import { parseJsonRecord } from './typeGuards.js';
import { listVolumes } from './volumes.js';
import { isLibraryMigrating } from './libraryMaintenance.js';
import { locateLibrary, RETIRED_MARKER_FILENAME } from './libraryLocator.js';
import { log } from './logger.js';

export const MARKER_FILENAME = '.nebulis-library.json';

export interface LibraryMarker {
  libraryId: string;
  // Not required at the type level: readMarker/readMarkerAsync only validate
  // libraryId (the only field any caller reads), so the type shouldn't claim
  // a guarantee the parser doesn't enforce. writeMarker always sets all four.
  createdAt?: string;
  appVersion?: string;
  note?: string;
  /** Set when "Use an existing library" stamped this marker onto a folder that had none. The folder was the user's, not
   *  something Nebulis created, so a database reset must never delete it. */
  adoptedUnverified?: boolean;
}

/** Thrown by ensureLibraryDir() when a relocated library is not reachable. */
export class LibraryUnavailableError extends Error {
  readonly code = 'LIBRARY_UNAVAILABLE';
  constructor(public readonly libraryDir: string) {
    super(`Library directory is not available: ${libraryDir}`);
    this.name = 'LibraryUnavailableError';
  }
}

interface LibraryConfig {
  path: string; // configured absolute path, or '' for default (local mode only)
  id: string; // libraryId, or '' if not yet assigned
  locationType: 'local' | 'network';
  network: NetworkLibraryConfig;
}

interface LibraryConfigRow {
  libraryPath: string;
  libraryId: string;
  libraryLocationType: string;
  libraryNetworkHost: string;
  libraryNetworkShare: string;
  libraryNetworkDomain: string;
  libraryNetworkUsername: string;
  libraryNetworkPasswordSealed: string;
  libraryNetworkSubpath: string;
}

let cache: LibraryConfig | null = null;

function load(): LibraryConfig {
  if (cache) return cache;
  const row = db
    .prepare<[], LibraryConfigRow>(
      `SELECT libraryPath, libraryId, libraryLocationType, libraryNetworkHost,
              libraryNetworkShare, libraryNetworkDomain, libraryNetworkUsername,
              libraryNetworkPasswordSealed, libraryNetworkSubpath
       FROM appSettings WHERE id = 1`,
    )
    .get();

  // decrypt() throws on bad ciphertext (e.g. DB restored with a different
  // DATA_KEY). Degrade to an empty password rather than 500ing every caller
  // of getLibraryDir() — same convention as telescopes.ts's rowToProfile.
  let password = '';
  if (row?.libraryNetworkPasswordSealed) {
    try {
      password = decrypt(row.libraryNetworkPasswordSealed);
    } catch (err) {
      console.warn(`[libraryPath] Failed to decrypt network library password: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  cache = {
    path: row?.libraryPath?.trim() ?? '',
    id: row?.libraryId ?? '',
    locationType: row?.libraryLocationType === 'network' ? 'network' : 'local',
    network: {
      host: row?.libraryNetworkHost ?? '',
      share: row?.libraryNetworkShare ?? '',
      domain: row?.libraryNetworkDomain ?? '',
      username: row?.libraryNetworkUsername ?? '',
      password,
      subpath: row?.libraryNetworkSubpath ?? '',
    },
  };
  return cache;
}

/** Drop the in-memory cache so the next read reflects the DB. */
export function refreshLibraryConfig(): void {
  cache = null;
}

/**
 * Races a promise against a timeout so a stale network mount can't block
 * forever. A stat/read against a stuck SMB share can hang far longer than any
 * reasonable request; this bounds the wait without canceling the underlying
 * libuv threadpool call (Node has no way to abort an in-flight fs syscall).
 * Exported for reuse by any other library code that touches a file under
 * getLibraryDir() from a request handler or background job — see callers in
 * library/gallery.ts, library/objects.ts, library/observations.ts,
 * library/processed.ts, library/housekeeping.ts, and routes/library.ts.
 */
/** Thrown by {@link withTimeout} when the wrapped promise loses the race.
 *  Lets a caller tell "the disk is slow/wedged right now" (retryable, a 503)
 *  apart from a real ENOENT (a 404). */
export class TimeoutError extends Error {
  constructor(ms: number) {
    super(`timed out after ${ms}ms`);
    this.name = 'TimeoutError';
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError(ms)), ms);
    promise.then(
      value => { clearTimeout(timer); resolve(value); },
      // `: unknown` — the lib signature types this rejection reason as `any`,
      // so without the annotation `err` is an implicit any. It is only passed
      // straight through to reject(), which takes unknown.
      (err: unknown) => { clearTimeout(timer); reject(err); },
    );
  });
}

const NETWORK_STAT_TIMEOUT_MS = 5_000;

/** Shared timeout for any fs.promises call against a library path outside
 *  this module. Same bound as the network-availability check above. */
export const LIBRARY_IO_TIMEOUT_MS = NETWORK_STAT_TIMEOUT_MS;

/** Longer bound for the read-and-serve routes (thumbnails, file bytes) when the
 *  library IS on a network share. A near-full disk / Time Machine pass can push
 *  a stat past 5s without anything being broken, and a slow stat that resolves
 *  beats a 503 the client renders as a broken image. */
export const LIBRARY_SERVE_IO_TIMEOUT_MS = 20_000;

/**
 * `stat` a file under the library for a read-and-serve route.
 *
 * Local library: a plain synchronous `statSync` is microseconds and cannot
 * hang (there is no wedged mount to protect against). Routing it through
 * `fs.promises` + the libuv threadpool is what produced 503s under load — the
 * threadpool would saturate with sharp decodes and a trivial metadata read
 * would queue behind them past the timeout. Sync skips the queue entirely.
 *
 * Network library: keep the async, timeout-bounded path, since a `statSync`
 * against a dead SMB mount blocks the whole event loop until the OS gives up.
 *
 * Throws `TimeoutError` (network, slow) or a normal ENOENT-style error
 * (missing) — callers map those to 503 vs 404.
 */
export async function statLibraryFileForServe(absPath: string): Promise<fs.Stats> {
  if (!isNetworkLocation()) return fs.statSync(absPath);
  return withTimeout(fs.promises.stat(absPath), LIBRARY_SERVE_IO_TIMEOUT_MS);
}

/**
 * The path under which a library file is actually stored. A network share can match names byte for byte, so an
 * accented name saved composed (NFC) is not found once something has copied it over decomposed (NFD), or the
 * reverse. Returns `absPath` unchanged when it exists, is plain ASCII, or neither form is there.
 */
export async function locateStoredFile(
  absPath: string,
  stat: (p: string) => Promise<fs.Stats> = statLibraryFileForServe,
): Promise<string> {
  const root = getLibraryDir();
  const relative = path.relative(root, absPath);
  if (relative.startsWith('..') || /^\p{ASCII}*$/u.test(relative)) return absPath;
  const forms = [absPath, path.join(root, relative.normalize('NFD')), path.join(root, relative.normalize('NFC'))];
  for (const candidate of new Set(forms)) {
    try {
      await stat(candidate);
      return candidate;
    } catch (err) {
      // Anything but "not there" (a slow share) is the caller's stat to report.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') break;
    }
  }
  return absPath;
}

/**
 * {@link statLibraryFileForServe} for a caller asking "is it there?": null when it is not.
 * A slow network share still throws `TimeoutError`, because "no answer" is not "no file".
 */
export async function statLibraryFileIfPresent(absPath: string): Promise<fs.Stats | null> {
  try {
    return await statLibraryFileForServe(absPath);
  } catch (err) {
    if (err instanceof TimeoutError) throw err;
    return null;
  }
}

/**
 * Build a LibraryMarker out of marker-file text, or null if the file isn't a
 * marker we recognize.
 *
 * This is the check that decides whether a directory is OUR library, and the
 * file it reads lives on removable media or a network share that any other
 * machine can write. So every field is copied through a type check rather than
 * the whole parsed blob being asserted: a marker carrying `libraryId: 42`
 * would previously have satisfied the `'libraryId' in parsed` test at the type
 * level and flowed into an id comparison as a non-string.
 */
function parseMarker(text: string): LibraryMarker | null {
  const parsed = parseJsonRecord(text);
  if (!parsed) return null;
  const { libraryId, createdAt, appVersion, note, adoptedUnverified } = parsed;
  if (typeof libraryId !== 'string' || libraryId.length === 0) return null;
  return {
    libraryId,
    createdAt: typeof createdAt === 'string' ? createdAt : undefined,
    appVersion: typeof appVersion === 'string' ? appVersion : undefined,
    note: typeof note === 'string' ? note : undefined,
    adoptedUnverified: adoptedUnverified === true ? true : undefined,
  };
}

/** How a marker read went, so a caller can tell a slow share from a missing file from a foreign marker. */
type MarkerRead =
  | { ok: true; marker: LibraryMarker }
  | { ok: false; why: 'timeout' | 'missing' | 'unreadable' | 'invalid'; code?: string };

function errnoOf(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string' ? err.code : undefined;
}

async function readMarkerDetailed(dir: string, timeoutMs: number): Promise<MarkerRead> {
  let raw: string;
  try {
    raw = await withTimeout(fs.promises.readFile(path.join(dir, MARKER_FILENAME), 'utf8'), timeoutMs);
  } catch (err) {
    if (err instanceof TimeoutError) return { ok: false, why: 'timeout' };
    const code = errnoOf(err);
    return { ok: false, why: code === 'ENOENT' ? 'missing' : 'unreadable', ...(code ? { code } : {}) };
  }
  const marker = parseMarker(raw);
  return marker ? { ok: true, marker } : { ok: false, why: 'invalid' };
}

/** Async, timeout-bounded equivalent of readMarker() for the network-share
 *  path, where a stale mount can otherwise hang the read indefinitely. */
async function readMarkerAsync(dir: string, timeoutMs: number): Promise<LibraryMarker | null> {
  const read = await readMarkerDetailed(dir, timeoutMs);
  return read.ok ? read.marker : null;
}

/**
 * True when the `LIBRARY_DIR` environment variable pins the library location.
 * When pinned, the stored relocation (local path or network share) is ignored
 * entirely, no marker file is required, and moving the library from the UI is
 * disabled. See `LIBRARY_DIR_OVERRIDE` in paths.ts.
 */
export function isLibraryPinned(): boolean {
  return LIBRARY_DIR_OVERRIDE !== null;
}

/** The built-in library location: the `LIBRARY_DIR` override when set,
 *  otherwise `{DATA_DIR}/library`. */
export function getDefaultLibraryDir(): string {
  return LIBRARY_DIR_OVERRIDE ?? path.join(DATA_DIR, 'library');
}

/** Where the library currently lives (the `LIBRARY_DIR` override, a configured
 *  path, a network share, or the default). No I/O for the network case — just
 *  builds the path string; call isLibraryAvailable() to know whether it's
 *  actually reachable right now.
 *
 *  For a network-share config this delegates to resolveNetworkLibraryPath(),
 *  which is a pure string builder on every platform: on Linux/Docker it returns
 *  a UNC-style display string rather than throwing, so this function does not
 *  throw either. A caller that only wants a human-readable description of the
 *  current location (to log or display it before resetting away from it) should
 *  still prefer describeLibraryLocation() below, so that a future change to the
 *  platform guards there cannot turn a label into a failed request. */
export function getLibraryDir(): string {
  if (LIBRARY_DIR_OVERRIDE) return LIBRARY_DIR_OVERRIDE;
  const cfg = load();
  if (cfg.locationType === 'network') return resolveNetworkLibraryPath(cfg.network);
  return cfg.path ? cfg.path : getDefaultLibraryDir();
}

/**
 * Same intent as getLibraryDir(), but guaranteed never to throw — for
 * display/logging only, never for an actual read or write.
 *
 * The try/catch is a safety net rather than an active code path:
 * resolveNetworkLibraryPath() is currently a pure string builder on every
 * platform, so the fallback below only fires if a platform guard is ever
 * reinstated there. Use this function (not getLibraryDir()) wherever the goal
 * is describing the current location for a response or a log line. The case
 * that matters is the reset route (POST /storage/library-location/reset): a
 * library relocated to a network share from another machine and then run on
 * Linux/Docker is exactly the "location is gone for good" situation it recovers
 * from, and it must not fail while describing what it is about to clear.
 */
export function describeLibraryLocation(): string {
  if (LIBRARY_DIR_OVERRIDE) return LIBRARY_DIR_OVERRIDE;
  const cfg = load();
  if (cfg.locationType === 'network') {
    try {
      return resolveNetworkLibraryPath(cfg.network);
    } catch {
      return `network share ${cfg.network.host}/${cfg.network.share}`;
    }
  }
  return cfg.path ? cfg.path : getDefaultLibraryDir();
}

/** True when the library is at its built-in location (not relocated to a
 *  local path or a network share). Always true when pinned by `LIBRARY_DIR`. */
export function isDefaultLocation(): boolean {
  if (LIBRARY_DIR_OVERRIDE) return true;
  const cfg = load();
  return cfg.locationType !== 'network' && !cfg.path;
}

/** True when the library is configured to live on a network share. Always
 *  false when pinned by `LIBRARY_DIR`. */
export function isNetworkLocation(): boolean {
  if (LIBRARY_DIR_OVERRIDE) return false;
  return load().locationType === 'network';
}

/**
 * When `LIBRARY_DIR` pins the location, clear any relocation left in the
 * database (e.g. a `libraryPath` from a machine this DB was copied off) so the
 * stored config can't fight the override or resurface if the env var is later
 * removed. Idempotent; safe to call on every boot. Call once at startup, after
 * migrations and before any request handler reads the config.
 */
export function reconcilePinnedLibraryConfig(): void {
  if (!LIBRARY_DIR_OVERRIDE) return;
  const row = db
    .prepare<[], { libraryPath: string; libraryLocationType: string; libraryNetworkHost: string }>(
      `SELECT libraryPath, libraryLocationType, libraryNetworkHost FROM appSettings WHERE id = 1`,
    )
    .get();
  if (!row) return;
  const stale =
    (row.libraryPath?.trim() ?? '') !== '' ||
    row.libraryLocationType === 'network' ||
    (row.libraryNetworkHost?.trim() ?? '') !== '';
  if (!stale) return;
  db.prepare(
    `UPDATE appSettings SET
       libraryPath = '', libraryLocationType = 'local',
       libraryNetworkHost = '', libraryNetworkShare = '', libraryNetworkDomain = '',
       libraryNetworkUsername = '', libraryNetworkPasswordSealed = '', libraryNetworkSubpath = ''
     WHERE id = 1`,
  ).run();
  refreshLibraryConfig();
  const was =
    row.libraryLocationType === 'network'
      ? `network share ${row.libraryNetworkHost}`
      : row.libraryPath;
  console.warn(
    `[libraryPath] LIBRARY_DIR override is active; cleared the stored library location (was "${was}").`,
  );
}

/**
 * Stable id for this install's library. Generated and persisted on first use
 * so a relocated drive can be matched back to us via its marker file.
 */
export function getLibraryId(): string {
  const cfg = load();
  if (cfg.id) return cfg.id;
  const id = randomUUID();
  db.prepare('UPDATE appSettings SET libraryId = ? WHERE id = 1').run(id);
  cache = { ...cfg, id };
  return id;
}

function readAppVersion(): string {
  // Best-effort; the marker is informational only.
  try {
    // parseJsonRecord + a typeof check rather than `JSON.parse(...) as
    // { version?: string }`: JSON.parse returns `any`, so that assertion was a
    // claim about a file on disk that nothing verified. A package.json holding
    // `"version": 3` would have flowed a number out of a `string` return.
    const pkg = parseJsonRecord(fs.readFileSync(path.join(DATA_DIR, '..', 'package.json'), 'utf8'));
    return typeof pkg?.version === 'string' ? pkg.version : '';
  } catch {
    return '';
  }
}

/**
 * Whether a database reset may recursively delete this library folder.
 *
 * "Use an existing library" accepts any non-empty folder and stamps a marker onto it, so a matching marker alone does
 * not prove Nebulis created the folder. Refused: a folder adopted without a marker of its own, a filesystem or volume
 * root, the user's home folder, and anything that holds the home folder or the data directory.
 */
export function canRemoveLibraryTree(dir: string, protectedDirs: string[] = [os.homedir(), DATA_DIR]): { ok: true } | { ok: false; reason: string } {
  const resolved = path.resolve(dir);
  if (path.parse(resolved).root === resolved) return { ok: false, reason: 'it is a filesystem root' };
  if (/^\/(Volumes|mnt|media)\/[^/]+$|^\/(run\/media|media)\/[^/]+\/[^/]+$/.test(resolved)) {
    return { ok: false, reason: 'it is the top of a drive' };
  }
  for (const guarded of protectedDirs) {
    const g = path.resolve(guarded);
    const rel = path.relative(resolved, g);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      return { ok: false, reason: 'it is, or contains, your home or data folder' };
    }
  }
  if (readMarker(resolved)?.adoptedUnverified) {
    return { ok: false, reason: 'it was adopted from an existing folder, so Nebulis cannot tell which files are its own' };
  }
  return { ok: true };
}

/** Read and parse the marker at a directory, or null if absent/invalid. */
export function readMarker(dir: string): LibraryMarker | null {
  try {
    return parseMarker(fs.readFileSync(path.join(dir, MARKER_FILENAME), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Leave a note beside a library folder that was moved elsewhere. The move copies the library and keeps the old one, with
 * its marker, so without a note the old folder looks like the library to anything searching for it by ID.
 * Best-effort: a drive that will not take a small file is not a reason to fail a move that already succeeded.
 */
export function retireLibraryCopy(dir: string, movedTo: string): void {
  try {
    fs.writeFileSync(
      path.join(dir, RETIRED_MARKER_FILENAME),
      JSON.stringify({ libraryId: getLibraryId(), movedTo, movedAt: new Date().toISOString(), note: 'This library was moved. This folder is an old copy and can be removed.' }, null, 2),
      'utf8',
    );
  } catch {
    // Informational only.
  }
}

/** Whether `dir` is an old copy this library left behind when it was moved away. */
export function isRetiredCopy(dir: string): boolean {
  try {
    const note: unknown = JSON.parse(fs.readFileSync(path.join(dir, RETIRED_MARKER_FILENAME), 'utf8'));
    return typeof note === 'object' && note !== null && 'libraryId' in note && note.libraryId === getLibraryId();
  } catch {
    return false;
  }
}

/** Write (or refresh) the marker file at a library directory. */
export function writeMarker(dir: string, libraryId: string, opts: { adoptedUnverified?: boolean } = {}): void {
  // A folder that becomes the library again (moved back to, or adopted) is no longer an old copy.
  try { fs.rmSync(path.join(dir, RETIRED_MARKER_FILENAME), { force: true }); } catch { /* informational only */ }
  const marker: LibraryMarker = {
    libraryId,
    createdAt: new Date().toISOString(),
    appVersion: readAppVersion(),
    note: 'This folder holds your Nebulis astronomy library. Do not rename or delete files here.',
    ...(opts.adoptedUnverified ? { adoptedUnverified: true } : {}),
  };
  fs.writeFileSync(path.join(dir, MARKER_FILENAME), JSON.stringify(marker, null, 2), 'utf8');
}

/**
 * Whether the library can be read/written right now.
 *
 * The default location is always considered available (it lives on the local
 * data directory). A relocated location (local path or network share) is
 * available only when the directory exists AND its marker matches our
 * libraryId. A folder that exists but has no marker, or a marker for a
 * different library, is treated as unavailable so we never write into the
 * wrong place or mistake an empty drive (or share) for data loss.
 *
 * For a network share this first attempts to (re)connect — see
 * libraryNetwork.ts's ensureNetworkLibraryConnected(), which fails fast via a
 * cached TCP reachability probe rather than hanging a native mount call
 * against a dead host. Async because that reachability probe and the
 * platform connect call (net use / mount_smbfs) are both real network I/O;
 * there are exactly three callers in the whole codebase (the auto-import
 * scheduler, the /library write-guard middleware, and the settings reset
 * route), all already in async contexts.
 *
 * The reachability probe only covers the *connect* step: it doesn't catch a
 * share that was already mounted and has since gone stale (server dropped
 * off Wi-Fi, session wedged). A stat/read against a stale SMB mount can block
 * far longer than a probe would suggest, so the existence and marker checks
 * below use fs.promises + withTimeout rather than the sync fs API. This
 * previously used fs.existsSync/readFileSync, which blocks the whole Node
 * event loop, not just this check: because the auto-import scheduler calls
 * this function unconditionally every 60s, a stale mount froze the entire
 * server (every route, not just library ones) until the OS's SMB client gave
 * up. See incident 2026-07-07.
 */
export async function isLibraryAvailable(): Promise<boolean> {
  return (await checkLibraryAvailability()).available;
}

/** Which check made the library unavailable. Logged and returned so a 503 always has a named cause. */
export type LibraryUnavailableStep =
  | 'not-configured'       // network location with no host or share saved
  | 'unsupported-platform' // network location on Linux or Docker
  | 'host-unreachable'     // TCP port 445 did not answer
  | 'not-mounted'          // macOS: the mount point is not in the mount table
  | 'path-invalid'         // the saved host, share or folder cannot form a path
  | 'folder-timeout'       // the library folder did not answer within the time limit
  | 'folder-error'         // the library folder could not be opened (permission, missing, network error)
  | 'marker-timeout'       // the marker file did not answer within the time limit
  | 'marker-missing'       // the folder is there but holds no Nebulis marker
  | 'marker-unreadable'    // the marker file exists but could not be read
  | 'marker-invalid'       // the marker file is not one of ours
  | 'marker-mismatch'      // the marker belongs to a different library
  | 'folder-missing'       // local drive: the saved folder is gone
  | 'not-found';           // local drive: gone, and not found elsewhere either

export interface LibraryAvailability {
  available: boolean;
  step?: LibraryUnavailableStep;
  /** Plain-language cause, safe to log and show: no password, no argv. */
  detail?: string;
  /** Windows `net use` or macOS mount error, when the connect step failed but the host answered. */
  connectError?: string;
  /** How long the whole check took. */
  ms: number;
}

const NETWORK_STEP_TEXT: Record<LibraryUnavailableStep, string> = {
  'not-configured': 'No server address or share name is saved for the network library.',
  'unsupported-platform': 'Network shares are not supported on this platform.',
  'host-unreachable': 'The server did not answer on the file-sharing port (445).',
  'not-mounted': 'The share is not mounted.',
  'path-invalid': 'The saved share path is not valid.',
  'folder-timeout': 'The library folder did not answer in time.',
  'folder-error': 'The library folder could not be opened.',
  'marker-timeout': 'The library marker file did not answer in time.',
  'marker-missing': 'The folder is reachable but holds no Nebulis library marker.',
  'marker-unreadable': 'The library marker file could not be read.',
  'marker-invalid': 'The library marker file is not valid.',
  'marker-mismatch': 'The folder holds a different Nebulis library.',
  'folder-missing': 'The library folder is not there.',
  'not-found': 'The library folder is not there and was not found elsewhere.',
};

function unavailable(
  started: number,
  step: LibraryUnavailableStep,
  extra: { detail?: string; connectError?: string } = {},
): LibraryAvailability {
  return {
    available: false,
    step,
    detail: extra.detail ? `${NETWORK_STEP_TEXT[step]} ${extra.detail}` : NETWORK_STEP_TEXT[step],
    ...(extra.connectError ? { connectError: extra.connectError } : {}),
    ms: Date.now() - started,
  };
}

/** The library check behind {@link isLibraryAvailable}, with the cause when it fails. Every failure is also
 *  logged, once per change of cause (see {@link reportAvailability}), never once per request. */
export function checkLibraryAvailability(): Promise<LibraryAvailability> {
  // A page load asks for dozens of thumbnails at once. Each used to run its own probe, folder
  // access and marker read against the share, and on a slow share those piled up and made the
  // slowness worse. Callers that arrive while a check is running share its answer.
  if (checkInFlight) return checkInFlight;
  const started = Date.now();
  checkInFlight = runAvailabilityChecks(started)
    .then(result => {
      lastAvailability = { ...result, checkedAt: started };
      reportAvailability(result);
      return result;
    })
    .finally(() => { checkInFlight = null; });
  return checkInFlight;
}

let checkInFlight: Promise<LibraryAvailability> | null = null;
let lastAvailability: (LibraryAvailability & { checkedAt: number }) | null = null;

/** The result of the most recent check, with no I/O. Null before the first one. For status and debug output. */
export function getLastLibraryAvailability(): (LibraryAvailability & { checkedAt: number }) | null {
  return lastAvailability;
}

async function runAvailabilityChecks(started: number): Promise<LibraryAvailability> {
  // Pinned by LIBRARY_DIR: treated like the default location (the operator owns
  // the path, it's created on demand, no marker check).
  if (LIBRARY_DIR_OVERRIDE) return { available: true, ms: 0 };
  const cfg = load();
  if (cfg.locationType === 'network') return checkNetworkLibrary(cfg, started);
  if (isDefaultLocation()) return { available: true, ms: 0 };
  const dir = getLibraryDir();
  if (fs.existsSync(dir)) {
    const marker = readMarker(dir);
    if (marker !== null && marker.libraryId === getLibraryId()) return { available: true, ms: Date.now() - started };
    // Not at the saved path. The drive may simply have come back somewhere else.
    if (await recoverRelocatedLibrary()) return { available: true, ms: Date.now() - started };
    return unavailable(started, marker === null ? 'marker-missing' : 'marker-mismatch', { detail: `Folder: ${dir}` });
  }
  if (await recoverRelocatedLibrary()) return { available: true, ms: Date.now() - started };
  return unavailable(started, 'not-found', { detail: `Folder: ${dir}` });
}

async function checkNetworkLibrary(cfg: LibraryConfig, started: number): Promise<LibraryAvailability> {
  // (Re)connect first. An unreachable host skips the filesystem probes entirely
  // rather than tying up a libuv thread on a bounded-but-still-blocking stat
  // against a dead share.
  const connect = await connectNetworkLibrary(cfg.network);
  if (!connect.reachable) {
    const cachedNote = connect.probeCached ? ' (answer cached from a check in the last 5 seconds)' : '';
    return unavailable(started, connect.failure ?? 'host-unreachable', {
      detail: connect.failure === 'host-unreachable' ? `Host: ${cfg.network.host}${cachedNote}` : undefined,
    });
  }
  const withConnect = (r: LibraryAvailability): LibraryAvailability =>
    connect.connectError && !r.available ? { ...r, connectError: connect.connectError } : r;

  // On macOS a stale mount that connect just force-unmounted is now gone;
  // reading the mount table (no filesystem touch) short-circuits before the
  // access() below could hang. On Windows this is a no-op (returns true).
  if (!(await isNetworkLibraryMounted())) return withConnect(unavailable(started, 'not-mounted'));
  let dir: string;
  try {
    dir = resolveNetworkLibraryPath(cfg.network);
  } catch (err) {
    return withConnect(unavailable(started, 'path-invalid', { detail: err instanceof Error ? err.message : undefined }));
  }
  try {
    await withTimeout(fs.promises.access(dir), NETWORK_STAT_TIMEOUT_MS);
  } catch (err) {
    if (err instanceof TimeoutError) {
      return withConnect(unavailable(started, 'folder-timeout', { detail: `No answer after ${NETWORK_STAT_TIMEOUT_MS / 1000} seconds.` }));
    }
    const code = errnoOf(err);
    return withConnect(unavailable(started, 'folder-error', { detail: code ? `Error ${code}.` : undefined }));
  }
  const read = await readMarkerDetailed(dir, NETWORK_STAT_TIMEOUT_MS);
  if (!read.ok) {
    const step: LibraryUnavailableStep = read.why === 'timeout' ? 'marker-timeout'
      : read.why === 'missing' ? 'marker-missing'
      : read.why === 'invalid' ? 'marker-invalid'
      : 'marker-unreadable';
    return withConnect(unavailable(started, step, { detail: read.code ? `Error ${read.code}.` : undefined }));
  }
  if (read.marker.libraryId !== getLibraryId()) return withConnect(unavailable(started, 'marker-mismatch'));
  return { available: true, ms: Date.now() - started };
}

// ─── Saying why, once ───────────────────────────────────────────────────────
// A page load makes dozens of library requests, each running the check above, so
// logging every failure would bury the cause under hundreds of identical lines.
// Log when the cause changes, say how long it was down when it clears, and while
// it persists repeat once a minute with how many requests were refused.

const UNAVAILABLE_REPEAT_MS = 60_000;
const EVENT_HISTORY_MAX = 30;
const eventHistory: { at: string; text: string }[] = [];

function remember(text: string): void {
  eventHistory.push({ at: new Date().toISOString(), text });
  if (eventHistory.length > EVENT_HISTORY_MAX) eventHistory.shift();
}

/** The last library availability changes in this run of the server, oldest first, so a debug log started
 *  after a drop can still say what happened and when. */
export function getLibraryAvailabilityHistory(): readonly { at: string; text: string }[] {
  return eventHistory;
}

let reported: { key: string; since: number; lastLoggedAt: number; refused: number } | null = null;

function describeLocation(): Record<string, string> {
  const cfg = load();
  if (cfg.locationType === 'network') {
    return { location: 'network', host: cfg.network.host, share: cfg.network.share, subpath: cfg.network.subpath };
  }
  return { location: 'local', path: getLibraryDir() };
}

function reportAvailability(result: LibraryAvailability): void {
  const now = Date.now();
  if (result.available) {
    if (reported) {
      log.info(
        { ...describeLocation(), downMs: now - reported.since, refusedChecks: reported.refused },
        '[library] available again',
      );
      remember(`available again after ${Math.round((now - reported.since) / 1000)} s`);
      reported = null;
    }
    return;
  }
  const key = `${result.step}|${result.detail}|${result.connectError ?? ''}`;
  const fields = {
    ...describeLocation(),
    step: result.step,
    detail: result.detail,
    connectError: result.connectError,
    checkMs: result.ms,
    platform: process.platform,
  };
  if (!reported) {
    reported = { key, since: now, lastLoggedAt: now, refused: 1 };
    log.warn(fields, `[library] unavailable: ${result.step}`);
    remember(`unavailable: ${result.step}. ${result.detail}${result.connectError ? ` Connect: ${result.connectError}` : ''}`);
    return;
  }
  reported.refused += 1;
  if (reported.key !== key) {
    reported.key = key;
    reported.lastLoggedAt = now;
    log.warn({ ...fields, downMs: now - reported.since }, `[library] still unavailable, cause changed: ${result.step}`);
    remember(`cause changed: ${result.step}. ${result.detail}${result.connectError ? ` Connect: ${result.connectError}` : ''}`);
  } else if (now - reported.lastLoggedAt >= UNAVAILABLE_REPEAT_MS) {
    reported.lastLoggedAt = now;
    log.warn({ ...fields, downMs: now - reported.since, refusedChecks: reported.refused }, `[library] still unavailable: ${result.step}`);
  }
}

/** The share answered too late. */
const SLOW_STEPS: ReadonlySet<LibraryUnavailableStep> = new Set(['folder-timeout', 'marker-timeout']);
/** Causes a share on Wi-Fi, or a sleeping NAS, recovers from by itself. Any other cause is certain the first time. */
const PASSING_STEPS: ReadonlySet<LibraryUnavailableStep> = new Set([
  ...SLOW_STEPS, 'host-unreachable', 'not-mounted', 'folder-error', 'marker-unreadable',
]);
const OUTAGE_MIN_CHECKS = 3;
const OUTAGE_MIN_MS = 60_000;

/** Whether the current outage is worth telling the user about. A passing cause has to fail several checks in a row
 *  over a full minute; the count alone is not enough, because one page load makes dozens of checks. This only decides
 *  what is shown: imports and other writes still stop at the first failed check. */
function isOutageConfirmed(step: LibraryUnavailableStep): boolean {
  if (!PASSING_STEPS.has(step)) return true;
  return reported !== null && reported.refused >= OUTAGE_MIN_CHECKS && Date.now() - reported.since >= OUTAGE_MIN_MS;
}

/** For tests: forget what has been reported. */
export function resetLibraryAvailabilityReport(): void {
  reported = null;
  eventHistory.length = 0;
  lastAvailability = null;
  checkInFlight = null;
}

// ─── Finding a library whose drive came back at a different path ────────────

export interface LibraryRecovery {
  /** The saved path that held nothing. */
  from: string;
  /** Where the library was found, and is now saved. */
  to: string;
  at: string;
}

let lastRecovery: LibraryRecovery | null = null;
let lastRecoveryAttempt = 0;
let recoveryInFlight: Promise<boolean> | null = null;
/** `isLibraryAvailable` runs every minute and on every library write; the drives are not searched that often. */
const RECOVERY_GAP_MS = 30_000;
const RECOVERY_IO_TIMEOUT_MS = 3_000;

/** The last time the library was found at a new path in this run of the server, for the Settings notice. */
export function getLibraryRecovery(): LibraryRecovery | null {
  return lastRecovery;
}

/**
 * Look for our library by its marker on the mounted drives, and if exactly one folder holds it, make that the saved
 * path. Called only when the saved path no longer holds the library, never while a move is running, and never for a
 * pinned or network location. Saying nothing is always the safe answer: an unavailable library only pauses imports,
 * while reconnecting to the wrong folder would start a second library.
 */
async function recoverRelocatedLibrary(): Promise<boolean> {
  if (recoveryInFlight) return recoveryInFlight;
  if (Date.now() - lastRecoveryAttempt < RECOVERY_GAP_MS) return false;
  lastRecoveryAttempt = Date.now();
  recoveryInFlight = (async () => {
    try {
      if (isLibraryMigrating()) return false;
      const libraryId = getLibraryId();
      if (!libraryId) return false;
      const from = getLibraryDir();
      const volumes = await listVolumes();
      const result = await locateLibrary({
        libraryId,
        configuredPath: from,
        volumeRoots: volumes.map(v => v.path),
        readMarkerId: async dir => (await readMarkerAsync(dir, RECOVERY_IO_TIMEOUT_MS))?.libraryId ?? null,
        isRetired: dir => withTimeout(fs.promises.access(path.join(dir, RETIRED_MARKER_FILENAME)), RECOVERY_IO_TIMEOUT_MS).then(() => true, () => false),
        listDirs: async dir => (await withTimeout(fs.promises.readdir(dir, { withFileTypes: true }), RECOVERY_IO_TIMEOUT_MS))
          .filter(e => e.isDirectory()).map(e => e.name),
      });
      if (result.status === 'ambiguous') {
        console.warn(`[library] ${result.dirs.length} folders hold this library's marker (${result.dirs.join(', ')}); not reconnecting by guesswork.`);
        return false;
      }
      if (result.status !== 'found') return false;
      await setLibraryPath(result.dir);
      lastRecovery = { from, to: result.dir, at: new Date().toISOString() };
      console.log(`[library] The library drive came back at a different path. Reconnected: ${from} -> ${result.dir}`);
      return true;
    } catch (err) {
      console.warn('[library] Looking for the library on the mounted drives failed:', err instanceof Error ? err.message : err);
      return false;
    } finally {
      recoveryInFlight = null;
    }
  })();
  return recoveryInFlight;
}

/** For tests: forget the throttle and any earlier recovery. */
export function resetLibraryRecovery(): void {
  lastRecovery = null;
  lastRecoveryAttempt = 0;
  recoveryInFlight = null;
}

/**
 * Ensure the library directory exists and return it. Safe to call before any
 * write. For the default location it creates the directory on demand. For a
 * relocated location it throws LibraryUnavailableError when the drive (or
 * network share) is not reachable, rather than recreating the path on the
 * wrong volume (on macOS, mkdir of an unmounted /Volumes/X path would
 * silently write to the boot disk).
 *
 * Note: this particular export is not currently called anywhere — the local
 * library write paths (server/lib/library/objects.ts etc.) use their own
 * simpler mkdir-if-missing helper, relying on the router-level guard and the
 * auto-import scheduler (both gated on isLibraryAvailable()) to keep writes
 * off a disconnected location. Kept in sync here so it isn't a landmine if a
 * future caller picks it up.
 */
export async function ensureLibraryDir(): Promise<string> {
  const dir = getLibraryDir();
  if (isDefaultLocation()) {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  if (!(await isLibraryAvailable())) throw new LibraryUnavailableError(dir);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Persist a new local library path and refresh the cache, clearing any
 * network configuration. Pass '' to reset to the default location. Does not
 * move any files; the migration engine handles the copy and writes the marker
 * before calling this.
 */
export async function setLibraryPath(newPath: string): Promise<void> {
  const wasNetwork = load().locationType === 'network';
  db.prepare(
    `UPDATE appSettings SET
       libraryPath = ?, libraryLocationType = 'local',
       libraryNetworkHost = '', libraryNetworkShare = '', libraryNetworkDomain = '',
       libraryNetworkUsername = '', libraryNetworkPasswordSealed = '', libraryNetworkSubpath = ''
     WHERE id = 1`,
  ).run(newPath.trim());
  refreshLibraryConfig();
  invalidateNetworkLibraryReachability();
  if (wasNetwork) await disconnectNetworkLibrary();
}

/**
 * Persist a network share as the library location (host/share/credentials —
 * the password encrypted via secretBox, same convention as
 * telescopeTransports.password) and refresh the cache. `libraryPath` is
 * cleared since the network columns become authoritative for path
 * resolution. Does not move any files; call this only after
 * libraryMigration.ts has copied and verified the data at the resolved path.
 */
export function setNetworkLibraryConfig(cfg: NetworkLibraryConfig): void {
  const sealed = cfg.password ? encrypt(cfg.password) : '';
  db.prepare(
    `UPDATE appSettings SET
       libraryPath = '', libraryLocationType = 'network',
       libraryNetworkHost = ?, libraryNetworkShare = ?, libraryNetworkDomain = ?,
       libraryNetworkUsername = ?, libraryNetworkPasswordSealed = ?, libraryNetworkSubpath = ?
     WHERE id = 1`,
  ).run(cfg.host.trim(), cfg.share.trim(), cfg.domain.trim(), cfg.username.trim(), sealed, cfg.subpath.trim());
  refreshLibraryConfig();
  // Drop any cached reachability for the old/new host so the next availability
  // check re-probes instead of trusting a stale (up to 5s) result.
  invalidateNetworkLibraryReachability();
}

export interface LibraryLocationInfo {
  path: string;
  isDefault: boolean;
  available: boolean;
  libraryId: string;
  locationType: 'local' | 'network';
  /** The built-in location ({DATA_DIR}/library), so the Settings UI can offer
   *  a one-click "move back to default" without the user browsing for it. */
  defaultPath: string;
  /** Non-secret network fields, kept even in local mode so the Settings UI can
   *  prefill the form with the last-used values. Never includes the password. */
  network: { host: string; share: string; domain: string; username: string; subpath: string };
  /** false on Linux/Docker — the UI should hide the "Network Share" option there. */
  networkLibrarySupported: boolean;
  /** true when the `LIBRARY_DIR` env var pins the location: the UI should hide
   *  "Change location" / "Move" and show the path as fixed by the deployment. */
  pinned: boolean;
  /** Set when the library's drive came back at a different path and Nebulis reconnected to it on its own. */
  recovered: LibraryRecovery | null;
  /** Why the library is unavailable, when it is. Absent while it is available. */
  unavailable?: {
    step: LibraryUnavailableStep;
    detail: string;
    connectError?: string;
    /** False while this may still be a short dropout: show the user nothing yet. See {@link isOutageConfirmed}. */
    confirmed: boolean;
    /** The share is there but answered too late, so it is not gone and must not be offered for a reset. */
    slow: boolean;
  };
}

export async function getLibraryLocationInfo(): Promise<LibraryLocationInfo> {
  const cfg = load();
  const availability = await checkLibraryAvailability();
  return {
    path: getLibraryDir(),
    isDefault: isDefaultLocation(),
    available: availability.available,
    defaultPath: getDefaultLibraryDir(),
    libraryId: getLibraryId(),
    locationType: cfg.locationType,
    network: {
      host: cfg.network.host,
      share: cfg.network.share,
      domain: cfg.network.domain,
      username: cfg.network.username,
      subpath: cfg.network.subpath,
    },
    networkLibrarySupported: process.platform === 'win32' || process.platform === 'darwin',
    pinned: isLibraryPinned(),
    recovered: lastRecovery,
    ...(!availability.available && availability.step
      ? {
          unavailable: {
            step: availability.step,
            detail: availability.detail ?? '',
            ...(availability.connectError ? { connectError: availability.connectError } : {}),
            confirmed: isOutageConfirmed(availability.step),
            slow: SLOW_STEPS.has(availability.step),
          },
        }
      : {}),
  };
}


/**
 * Whether `otherPath` is on the same filesystem device as the library. Statted here
 * so callers can ask the question without holding the library path themselves.
 * Anything that cannot be statted answers false.
 */
export function isOnSameDeviceAsLibrary(otherPath: string): boolean {
  try {
    return fs.statSync(otherPath).dev === fs.statSync(getLibraryDir()).dev;
  } catch {
    return false;
  }
}
