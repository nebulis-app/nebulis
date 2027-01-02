/**
 * Transport rows attached to a telescope profile. One profile can have
 * multiple transports — e.g. a Seestar reachable over both SMB (LAN) and a
 * USB-mounted eMMC, or a Dwarf reachable over both FTP (Wi-Fi) and USB.
 * `selectActiveTransport` picks which one the I/O dispatcher should use on a
 * given request: a present local mount wins, then FTP, then SMB; tiebreak by
 * priority asc, then lastSeenAt desc.
 */
import { randomUUID } from 'crypto';
import { statSync } from 'fs';
import db from './db.js';
import { encrypt, decrypt, looksSealed } from './crypto/secretBox.js';
import { driveBlockFor, remappedPathFor } from './driveBindingState.js';

// Single source of truth for the transport union — every consumer (routes'
// z.enum validation, the OpenAPI schema, deviceIdentity, telescopes.ts's
// TelescopeProfile.connectionType) derives from this instead of hand-copying
// the literal union, so a new transport kind only needs to be added here.
//
//   smb   — LAN share (Seestar, generic NAS)
//   local — direct filesystem path (USB-mounted eMMC / SD card)
//   ftp   — anonymous FTP (DWARFLAB devices; their only network interface)
export const TRANSPORT_KINDS = ['smb', 'local', 'ftp'] as const;
export type TransportKind = (typeof TRANSPORT_KINDS)[number];
export function isTransportKind(value: string): value is TransportKind {
  return TRANSPORT_KINDS.some((entry) => entry === value);
}

export interface TelescopeTransport {
  id: string;
  profileId: string;
  kind: TransportKind;
  /** Lower wins. Default 100 for SMB, 50 for local — so a freshly-plugged
   *  USB drive overrides a configured SMB profile without a priority bump. */
  priority: number;
  hostname: string;
  shareName: string;
  username: string;
  /** Decrypted in-memory. Always encrypted at rest. */
  password: string;
  localPath: string;
  /** Unix ms of the last successful list/get/put against this transport. */
  lastSeenAt: number | null;
  createdAt: string;
  /** True when the stored password could not be decrypted (e.g. DATA_KEY changed
   *  after a backup restore). The transport will be skipped by selectActiveTransport
   *  and the user must re-enter credentials in Settings. */
  decryptFailed?: boolean;
}

interface TelescopeTransportRow {
  id: string;
  profileId: string;
  kind: string;
  priority: number;
  hostname: string;
  shareName: string;
  username: string;
  password: string;
  localPath: string;
  lastSeenAt: number | null;
  createdAt: string;
}

// Queried directly rather than through telescopes.ts to avoid a circular
// import (telescopes.ts already imports this module).
const pinnedTransportStmt = db.prepare<[string], { pinnedTransportId: string | null }>(
  'SELECT pinnedTransportId FROM telescopeProfiles WHERE id = ?',
);

const stmts = {
  getByProfile: db.prepare<[string], TelescopeTransportRow>(
    'SELECT * FROM telescopeTransports WHERE profileId = ? ORDER BY priority ASC, createdAt ASC',
  ),
  getById: db.prepare<[string], TelescopeTransportRow>(
    'SELECT * FROM telescopeTransports WHERE id = ?',
  ),
  insert: db.prepare(
    `INSERT INTO telescopeTransports
       (id, profileId, kind, priority, hostname, shareName, username, password,
        localPath, lastSeenAt, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ),
  update: db.prepare(
    `UPDATE telescopeTransports
        SET kind = ?, priority = ?, hostname = ?, shareName = ?, username = ?,
            password = ?, localPath = ?
      WHERE id = ?`,
  ),
  delete: db.prepare('DELETE FROM telescopeTransports WHERE id = ?'),
  touchLastSeen: db.prepare('UPDATE telescopeTransports SET lastSeenAt = ? WHERE id = ?'),
};

function asKind(value: string | undefined | null): TransportKind {
  return value != null && isTransportKind(value) ? value : 'smb';
}

function defaultPriority(kind: TransportKind): number {
  // Lower beats higher. A local mount is structurally faster and avoids the
  // network entirely, so it leads. FTP sits between local and SMB: it is the
  // only network path a Dwarf has, and a profile that has both is a Dwarf
  // whose USB cable is unplugged more often than not.
  if (kind === 'local') return 50;
  if (kind === 'ftp') return 75;
  return 100;
}

function rowToTransport(row: TelescopeTransportRow): TelescopeTransport {
  let decryptedPassword = '';
  let decryptFailed = false;
  if (row.password) {
    if (!looksSealed(row.password)) {
      // Plaintext password stored before encryption was introduced — use as-is.
      // The startup migration in db.ts will re-encrypt it on next boot.
      decryptedPassword = row.password;
    } else {
      try {
        decryptedPassword = decrypt(row.password);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // GCM auth tag failure: DATA_KEY likely changed (backup restore with a
        // different key). Flag the transport so selectActiveTransport skips it
        // and the user gets a clear prompt to re-enter credentials.
        decryptFailed = true;
        console.error(
          `[transports] Cannot decrypt password for transport ${row.id} (${row.kind} / ${row.hostname || row.localPath}): ${msg}. ` +
          'This usually means DATA_KEY changed after a backup restore. Re-enter the credentials in Settings to fix it.',
        );
      }
    }
  }
  return {
    id: row.id,
    profileId: row.profileId,
    kind: asKind(row.kind),
    priority: row.priority,
    hostname: row.hostname,
    shareName: row.shareName,
    username: row.username,
    password: decryptedPassword,
    localPath: row.localPath,
    lastSeenAt: row.lastSeenAt,
    createdAt: row.createdAt,
    decryptFailed: decryptFailed || undefined,
  };
}

export function getTransportsForProfile(profileId: string): TelescopeTransport[] {
  return stmts.getByProfile.all(profileId).map(rowToTransport);
}

export function getTransportById(id: string): TelescopeTransport | null {
  const row = stmts.getById.get(id);
  return row ? rowToTransport(row) : null;
}

export function addTransport(
  profileId: string,
  data: Partial<TelescopeTransport>,
): TelescopeTransport {
  const kind = asKind(data.kind);
  const transport: TelescopeTransport = {
    id: randomUUID(),
    profileId,
    kind,
    priority: data.priority ?? defaultPriority(kind),
    hostname: data.hostname ?? '',
    shareName: data.shareName ?? 'EMMC Images',
    // 'guest' is the SMB default; FTP transports (Dwarf) default to
    // 'anonymous', their documented FTP login.
    username: data.username ?? (kind === 'ftp' ? 'anonymous' : 'guest'),
    password: data.password ?? '',
    localPath: data.localPath ?? '',
    lastSeenAt: null,
    createdAt: new Date().toISOString(),
  };
  stmts.insert.run(
    transport.id, transport.profileId, transport.kind, transport.priority,
    transport.hostname, transport.shareName, transport.username,
    transport.password ? encrypt(transport.password) : '',
    transport.localPath, transport.lastSeenAt, transport.createdAt,
  );
  invalidateActiveTransportCache(profileId);
  return transport;
}

const profileConnectionStmts = {
  get: db.prepare<[string], { hostname: string; localPath: string }>('SELECT hostname, localPath FROM telescopeProfiles WHERE id = ?'),
  setNetwork: db.prepare('UPDATE telescopeProfiles SET hostname = ?, shareName = ?, username = ?, password = ? WHERE id = ?'),
  setHost: db.prepare('UPDATE telescopeProfiles SET hostname = ?, username = ?, password = ? WHERE id = ?'),
  setPath: db.prepare('UPDATE telescopeProfiles SET localPath = ? WHERE id = ?'),
};

/**
 * Keep the profile's own connection columns equal to the transport they stand for: the one that had the same address,
 * or the telescope's only one of its sort. Edit Telescope is filled in from those columns, so a stale one there showed
 * the old address and saved it back.
 */
function mirrorToProfile(before: TelescopeTransport, after: TelescopeTransport): void {
  const profile = profileConnectionStmts.get.get(after.profileId);
  if (!profile) return;
  const isLocal = (t: TelescopeTransport) => t.kind === 'local';
  if (isLocal(before) !== isLocal(after)) return;
  const only = getTransportsForProfile(after.profileId).filter(t => isLocal(t) === isLocal(after)).length === 1;
  if (isLocal(after)) {
    if (only || profile.localPath === before.localPath) profileConnectionStmts.setPath.run(after.localPath, after.profileId);
    return;
  }
  if (!only && profile.hostname !== before.hostname) return;
  const password = after.password ? encrypt(after.password) : '';
  if (after.kind === 'ftp') profileConnectionStmts.setHost.run(after.hostname, after.username, password, after.profileId);
  else profileConnectionStmts.setNetwork.run(after.hostname, after.shareName, after.username, password, after.profileId);
}

export function updateTransport(
  id: string,
  data: Partial<TelescopeTransport>,
): TelescopeTransport | null {
  const existing = stmts.getById.get(id);
  if (!existing) return null;
  const current = rowToTransport(existing);
  const merged: TelescopeTransport = {
    ...current,
    ...data,
    id: current.id,
    profileId: current.profileId,
    createdAt: current.createdAt,
  };
  merged.kind = asKind(merged.kind);
  stmts.update.run(
    merged.kind, merged.priority,
    merged.hostname, merged.shareName, merged.username,
    merged.password ? encrypt(merged.password) : '',
    merged.localPath,
    id,
  );
  mirrorToProfile(current, merged);
  invalidateActiveTransportCache(merged.profileId);
  const refreshed = stmts.getById.get(id);
  return refreshed ? rowToTransport(refreshed) : null;
}

export function deleteTransport(id: string): boolean {
  const existing = stmts.getById.get(id);
  if (!existing) return false;
  stmts.delete.run(id);
  invalidateActiveTransportCache(existing.profileId);
  return true;
}

export function markTransportSeen(id: string): void {
  stmts.touchLastSeen.run(Date.now(), id);
}

// ─── Active-transport selection ─────────────────────────────────────────────
// Cheap heuristics, cached for 30s per profile to avoid re-stating the volume
// on every smbListDir call during a single import sweep.

interface CacheEntry {
  transport: TelescopeTransport | null;
  expiresAt: number;
}
const activeCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 30_000;

export function invalidateActiveTransportCache(profileId?: string): void {
  if (profileId === undefined) {
    activeCache.clear();
  } else {
    activeCache.delete(profileId);
  }
}

/** A local transport pointed at wherever its own drive is mounted now (see driveBindingState.ts). */
function withCurrentMount(t: TelescopeTransport): TelescopeTransport {
  const now = t.kind === 'local' ? remappedPathFor(t.id) : null;
  return now && now !== t.localPath ? { ...t, localPath: now } : t;
}

/** A cached USB choice is only as good as its drive: one unplugged since must not keep being chosen for the rest of the 30 seconds. */
function cachedChoiceStillHolds(t: TelescopeTransport | null): boolean {
  return t?.kind !== 'local' || localMountPresent(t.localPath);
}

function localMountPresent(localPath: string): boolean {
  if (!localPath) return false;
  try {
    const stat = statSync(localPath);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Pick the transport the import pipeline should use for a profile right now.
 *
 * Algorithm:
 *  1. Among `local` transports whose `localPath` currently resolves to a
 *     directory, return the one with lowest priority (tiebreak by most
 *     recent lastSeenAt). A transport's path is followed to wherever its own
 *     drive is mounted now, and skipped while the drive at that path belongs
 *     to a different telescope (both recorded by driveBindings.ts).
 *  2. Otherwise, among FTP transports that have a hostname configured, return
 *     the one with lowest priority (same tiebreak).
 *  3. Otherwise, among SMB transports that have a hostname configured,
 *     return the one with lowest priority (same tiebreak).
 *  4. If none applies, return null — the caller should skip this profile
 *     this tick. We do not actively probe network reachability here; the
 *     import itself will fail and report "not reachable" back to the user.
 *
 * Results cached 30s per profileId. The cache is invalidated whenever a
 * transport for the profile is added, updated, or deleted.
 *
 * `preloadedTransports` lets a caller that already fetched (and decrypted)
 * this profile's transports for another purpose in the same request hand
 * them in, instead of paying a second AES decrypt per transport on a cold
 * 30s cache.
 */
export function selectActiveTransport(
  profileId: string,
  preloadedTransports?: TelescopeTransport[],
): TelescopeTransport | null {
  const cached = activeCache.get(profileId);
  if (cached && cached.expiresAt > Date.now() && cachedChoiceStillHolds(cached.transport)) return cached.transport;

  const transports = preloadedTransports ?? getTransportsForProfile(profileId);
  const orderForSelection = [...transports].sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0);
  });

  // Warn once per selection cycle if any transport has a broken password so the
  // log makes it obvious why the import isn't using a particular transport.
  const broken = orderForSelection.filter(t => t.decryptFailed);
  if (broken.length > 0) {
    console.error(
      `[transports] Skipping ${broken.length} transport(s) for profile ${profileId} with unreadable credentials: ` +
      broken.map(t => `${t.id} (${t.kind})`).join(', ') +
      '. Re-enter credentials in Settings > Telescopes.',
    );
  }
  const usable = orderForSelection.filter(t => !t.decryptFailed);

  let chosen: TelescopeTransport | null = null;

  // Manual pin, if set, wins outright — honored even when not currently
  // reachable, so the import pipeline reports a real "not reachable" error
  // against the transport the user actually chose instead of silently
  // switching to a different one. A pin pointing at a deleted transport or
  // one with unreadable credentials falls through to the heuristic below.
  const pinnedRow = pinnedTransportStmt.get(profileId);
  if (pinnedRow?.pinnedTransportId) {
    const pinned = usable.find(t => t.id === pinnedRow.pinnedTransportId);
    if (pinned) chosen = withCurrentMount(pinned);
  }

  // First pass: any local transport whose mount is present. A drive that belongs to a different telescope is not
  // this one's mount, whatever path it sits at, and a drive that moved is followed to where it is now.
  if (!chosen) {
    for (const t of usable) {
      if (t.kind !== 'local' || driveBlockFor(t.id)) continue;
      const current = withCurrentMount(t);
      if (localMountPresent(current.localPath)) {
        chosen = current;
        break;
      }
    }
  }
  // Second pass: FTP transports with a configured hostname. Ranked above SMB
  // because a profile carrying both is a Dwarf, and SMB is not something a
  // Dwarf serves — the SMB row would be a leftover from an earlier edit.
  if (!chosen) {
    for (const t of usable) {
      if (t.kind === 'ftp' && t.hostname.trim() !== '') {
        chosen = t;
        break;
      }
    }
  }
  // Third pass: SMB transports with a configured hostname.
  if (!chosen) {
    for (const t of usable) {
      if (t.kind === 'smb' && t.hostname.trim() !== '') {
        chosen = t;
        break;
      }
    }
  }

  activeCache.set(profileId, { transport: chosen, expiresAt: Date.now() + CACHE_TTL_MS });
  return chosen;
}
