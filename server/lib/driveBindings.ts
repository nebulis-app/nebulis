/**
 * Tells USB drives apart by the device ID Nebulis wrote on them, not by where the OS mounted them.
 *
 * Two telescopes of one model look identical from the outside: the same `MyWorks/` folder, often the same volume name.
 * With both plugged in, the OS hands out `/Volumes/SEESTAR` and `/Volumes/SEESTAR 1` (or drive letters) in plug-in
 * order, so a telescope whose USB path was saved as a plain folder can end up importing the other one's files. The fix
 * is the `.nebulis.dat` file `deviceIdentity.ts` already writes on a telescope's storage:
 *
 *   - `refreshDriveBindings` reads the ID on every mounted telescope drive and records, per USB transport, where that
 *     telescope's own drive is now, or that a different telescope's drive is sitting at the saved path.
 *     `selectActiveTransport` follows or skips accordingly.
 *   - `prepareActiveTransport` is what an import calls: it refreshes, selects, and refuses with a plain-language
 *     message instead of importing from the wrong drive.
 *   - `bindProfileToDrive` runs when a person picks a drive for a telescope: it marks the drive (writing the
 *     telescope's ID on it) so every later plug-in is recognized.
 *
 * A drive Nebulis cannot read an ID from (never marked, or read-only) is trusted at its saved path as long as it has the
 * telescope's folders (`inspectDriveFor`). One with another family's folders, or none at all (a blank memory card given
 * the telescope's old drive letter), is never imported from or marked, whatever ID it carries.
 * Opting out of identity tracking on a telescope (`trackDeviceIdentity`) opts out of all of this.
 */
import fs from 'fs';
import path from 'path';
import {
  detectDrives, foreignDriveFamily, inspectDriveFor, readDeviceIdNear, type DetectedDrive, type DriveFamily,
} from './driveEnumeration.js';
import { identityRootOf, readIdentity, writeIdentity, writeIdentityIfMissing } from './deviceIdentity.js';
import { setDriveBindings, driveBlocksForProfile, isClaimable, type DriveBlock, type DriveMismatch } from './driveBindingState.js';
import {
  getTransportsForProfile, selectActiveTransport, invalidateActiveTransportCache, type TelescopeTransport,
} from './telescopeTransports.js';
import { getWalkerConfig } from './walkers/index.js';
import {
  getAllProfiles, getProfileByDeviceId, setProfileDeviceId, type TelescopeProfile,
} from './telescopes.js';

/** Re-scan no more often than this unless asked to: listing drives can mean a PowerShell call on Windows. */
const MIN_SCAN_GAP_MS = 5_000;

let lastScanAt = 0;
let inFlight: Promise<void> | null = null;

function drivePathOf(d: DetectedDrive): string {
  return d.asiairSubPath ? path.join(d.mountPath, d.asiairSubPath) : d.mountPath;
}

function sameDirectory(a: string, b: string): boolean {
  const norm = (p: string) => path.normalize(p).replace(/[\\/]+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

/** The plugged-in drive carrying this ID, as long as its folders do not rule this kind of telescope out. */
async function findMarkedDrive(
  drives: DetectedDrive[], profile: TelescopeProfile, deviceId: string,
): Promise<DetectedDrive | undefined> {
  for (const d of drives) {
    if (d.alreadyKnownDeviceId === deviceId && (await inspectDriveFor(drivePathOf(d), profile.kind)).hasOwnFolders !== false) return d;
  }
  return undefined;
}

async function scan(): Promise<void> {
  const tracked = getAllProfiles().filter(p => p.trackDeviceIdentity);
  const withLocal = tracked
    .map(p => ({ profile: p, transports: getTransportsForProfile(p.id).filter(t => t.kind === 'local' && !t.decryptFailed) }))
    .filter(x => x.transports.length > 0);

  const remapped = new Map<string, string>();
  const blocked = new Map<string, DriveBlock>();
  if (withLocal.length > 0) {
    // Listed only when a telescope's drive is not where it was saved: one sleeping network volume can hold the list up for seconds.
    let listing: Promise<DetectedDrive[]> | null = null;
    for (const { profile, transports } of withLocal) {
      for (const t of transports) {
        const here = t.localPath ? await readDeviceIdNear(t.localPath) : null;
        const { hasOwnFolders, looksLike } = await inspectDriveFor(t.localPath, profile.kind);
        const empty = hasOwnFolders === false && !looksLike;
        const mine = profile.deviceId;
        const block = (ownerName: string | null) => blocked.set(t.id, {
          transportId: t.id, profileId: profile.id, path: t.localPath, foundDeviceId: here, ownerName, looksLike, empty,
        });

        if (!mine) {
          // Not paired yet. Only a drive that plainly belongs to another telescope is a problem.
          const owner = here ? getProfileByDeviceId(here) : null;
          if (hasOwnFolders === false) block(null);
          else if (owner && owner.id !== profile.id) block(owner.name);
          continue;
        }
        if (here === mine && hasOwnFolders !== false) continue; // The right drive is where it was saved.

        listing ??= detectDrives();
        const own = await findMarkedDrive(await listing, profile, mine);
        if (own) {
          const now = drivePathOf(own);
          if (!sameDirectory(now, t.localPath)) remapped.set(t.id, now);
          continue;
        }
        // The telescope's own drive is not plugged in. Whatever is at the saved path is somebody else's.
        if (hasOwnFolders === false) block(null);
        else if (here) block(getProfileByDeviceId(here)?.name ?? null);
      }
    }
  }

  // Which USB paths have a drive at them right now. Plugging one in or pulling one out changes neither map above, but it changes
  // which transport an import should use.
  const present = withLocal
    .flatMap(x => x.transports)
    .filter(t => { const p = remapped.get(t.id) ?? t.localPath; return !!p && fs.existsSync(p); })
    .map(t => t.id)
    .sort()
    .join(',');
  const drivesChanged = present !== currentPresent;
  currentPresent = present;

  const changed = JSON.stringify([...remapped]) !== JSON.stringify([...currentRemapped])
    || JSON.stringify([...blocked.keys()]) !== JSON.stringify([...currentBlocked]);
  currentRemapped = remapped;
  currentBlocked = new Set(blocked.keys());
  setDriveBindings({ remapped, blocked });
  // `selectActiveTransport` caches its answer for 30 s; a drive that moved, a wrong one that arrived, or one plugged in or out must not wait.
  if (changed || drivesChanged) invalidateActiveTransportCache();
}

let currentRemapped = new Map<string, string>();
let currentBlocked = new Set<string>();
let currentPresent = '';

/** Re-read which drive is where. Safe to call often; concurrent calls share one scan. `maxAgeMs` accepts an older one. */
export async function refreshDriveBindings(opts: { force?: boolean; maxAgeMs?: number } = {}): Promise<void> {
  if (inFlight) return inFlight;
  if (!opts.force && Date.now() - lastScanAt < (opts.maxAgeMs ?? MIN_SCAN_GAP_MS)) return;
  inFlight = scan()
    .catch(err => {
      console.warn('[driveBindings] drive scan failed:', err instanceof Error ? err.message : err);
    })
    .finally(() => {
      lastScanAt = Date.now();
      inFlight = null;
    });
  return inFlight;
}

function blockMessage(profile: TelescopeProfile, b: Pick<DriveBlock, 'path' | 'ownerName' | 'looksLike' | 'empty'>): string {
  if (b.empty) {
    return `The drive at ${b.path} has no telescope folders on it, so Nebulis left it alone. Plug in ${profile.name}'s own drive and try again.`;
  }
  if (b.looksLike) {
    return `The USB drive at ${b.path} looks like a ${b.looksLike} drive, not ${profile.name}'s. Plug in ${profile.name}'s own drive, or unplug the other one.`;
  }
  return b.ownerName
    ? `The USB drive at ${b.path} belongs to ${b.ownerName}, not ${profile.name}. Plug in ${profile.name}'s own drive, or unplug the other one.`
    : `The USB drive at ${b.path} is not the one Nebulis paired with ${profile.name}. Plug in ${profile.name}'s own drive, or unplug the other one.`;
}

async function isFolder(p: string): Promise<boolean> {
  return fs.promises.stat(p).then(s => s.isDirectory(), () => false);
}

/**
 * Why a USB import cannot run: the drive is not plugged in, or its path is not where the telescope keeps its files.
 * Null when it can, or when this is not a USB import. A missing folder reads as an empty one further down, so without
 * this the sync finished as if the telescope had nothing new.
 */
async function missingUsbStorage(profile: TelescopeProfile, transport: TelescopeTransport | null): Promise<string | null> {
  if (transport && transport.kind !== 'local') return null;
  if (!transport && driveBlocksForProfile(profile.id).length > 0) return null; // refused below, with its own reason
  const saved = getTransportsForProfile(profile.id);
  const localPath = transport?.localPath
    ?? saved.find(t => t.kind === 'local' && t.localPath)?.localPath
    // A telescope saved before connections had their own rows.
    ?? (saved.length === 0 && profile.connectionType === 'local' ? profile.localPath : '');
  if (!localPath) return null;
  if (!await isFolder(localPath)) {
    return `${profile.name}'s USB storage is not connected. Nebulis looked for it at ${localPath}. Plug it in and try again, or change the path in Settings, Telescopes.`;
  }
  const { basePath } = getWalkerConfig(profile.kind);
  if (basePath && !await isFolder(path.join(localPath, basePath))) {
    // The wrong drive, or an empty one, is explained better by the identity check.
    if (profile.trackDeviceIdentity && (await inspectDriveFor(localPath, profile.kind)).hasOwnFolders === false) return null;
    return `There is no ${basePath} folder in ${localPath}. Choose the folder that contains ${basePath} in Settings, Telescopes, ${profile.name}.`;
  }
  return null;
}

/**
 * Settle which transport an import should use, or say why none can be used. Replaces a bare `selectActiveTransport`
 * in the import paths: it scans first (so a drive that moved is followed), and it refuses to import from a USB drive
 * that belongs to a different telescope. `mismatch` is set when no telescope owns the refused drive.
 */
export async function prepareActiveTransport(
  profile: TelescopeProfile,
): Promise<{ transport: TelescopeTransport | null; error: string | null; mismatch?: DriveMismatch }> {
  // Scanned even with tracking off on this telescope: the scan is what forgets a refusal from before it was turned off.
  await refreshDriveBindings({ force: true });
  const transport = selectActiveTransport(profile.id);
  // `claimable`: no telescope owns the drive and it could be this one's, so the person may say it is.
  const refused = (error: string, transportId: string, path: string, claimable: boolean) => ({
    transport: null,
    error,
    ...(claimable ? { mismatch: { profileId: profile.id, transportId, path } } : {}),
  });

  const absent = await missingUsbStorage(profile, transport);
  if (absent) return { transport: null, error: absent };

  if (transport?.kind === 'local' && profile.trackDeviceIdentity) {
    // The scan is a few seconds old at most, but this is the last look before files are copied.
    const check = await checkDriveMatchesProfile(profile, transport.localPath);
    if (!check.ok) return refused(check.message, transport.id, transport.localPath, check.claimable);
  }
  if (!transport) {
    const block = driveBlocksForProfile(profile.id)[0];
    if (block) return refused(blockMessage(profile, block), block.transportId, block.path, isClaimable(block));
  }
  return { transport, error: null };
}

/** True when nothing at `localPath` says it is not this telescope's drive. One with its folders but no readable ID passes. */
export async function checkDriveMatchesProfile(
  profile: TelescopeProfile,
  localPath: string,
): Promise<{ ok: true } | { ok: false; message: string; ownerName: string | null; claimable: boolean }> {
  const { hasOwnFolders, looksLike } = await inspectDriveFor(localPath, profile.kind);
  if (hasOwnFolders === false) {
    return { ok: false, ownerName: null, claimable: false, message: blockMessage(profile, { path: localPath, ownerName: null, looksLike, empty: !looksLike }) };
  }
  const here = localPath ? await readDeviceIdNear(localPath) : null;
  if (!here) return { ok: true };
  const owner = getProfileByDeviceId(here);
  if (profile.deviceId) {
    if (here === profile.deviceId) return { ok: true };
  } else if (!owner || owner.id === profile.id) {
    return { ok: true };
  }
  const ownerName = owner?.name ?? null;
  return { ok: false, ownerName, claimable: !ownerName, message: blockMessage(profile, { path: localPath, ownerName, looksLike: null, empty: false }) };
}

// ─── Storage reached over the network ───────────────────────────────────────

export type StorageIdentityVerdict =
  /** Nothing to learn or act on: no ID on the storage, or it is this telescope's. */
  | { action: 'keep' }
  /** The telescope has no ID yet and the storage carries one nobody else owns. */
  | { action: 'adopt'; deviceId: string }
  /** The storage is not obviously this telescope's. The import still runs (see below); this is what to tell the owner. */
  | { action: 'warn'; reason: 'other-telescope' | 'different-id'; found: string; ownerName: string | null };

/**
 * What the ID on a share or FTP server says about the telescope being imported from it. `storageId` is the ID actually on the
 * storage (null when there is none, or it could not be written and read back).
 *
 * This is the warn-only half of checking network storage the way `checkDriveMatchesProfile` checks a USB drive: a camera that picks
 * up another camera's address would otherwise be imported under the wrong telescope. It does not refuse yet, because a telescope first
 * paired over USB may already carry a different ID on its share (the import used to write a fresh one instead of handing over the
 * telescope's own), and those must not be locked out on the day this ships.
 */
export function judgeStorageIdentity(profile: TelescopeProfile, storageId: string | null): StorageIdentityVerdict {
  if (!storageId || storageId === profile.deviceId) return { action: 'keep' };
  const owner = getProfileByDeviceId(storageId);
  if (owner && owner.id !== profile.id) return { action: 'warn', reason: 'other-telescope', found: storageId, ownerName: owner.name };
  if (profile.deviceId) return { action: 'warn', reason: 'different-id', found: storageId, ownerName: null };
  return { action: 'adopt', deviceId: storageId };
}

// ─── Pairing a drive with a telescope ───────────────────────────────────────

export type BindResult =
  /** The drive carries this telescope's ID. `wrote` is true when this call put it there. */
  | { status: 'paired'; deviceId: string; wrote: boolean }
  /** The drive could not be marked, so it stays recognized by its path alone, as before. */
  | { status: 'unmarked'; reason: 'read-only' | 'tracking-off' | 'missing' | 'no-telescope-folders' }
  /** The drive belongs to someone else, or this telescope is already paired with another drive. */
  | { status: 'conflict'; reason: 'other-telescope' | 'different-drive' | 'telescope-paired-elsewhere'; ownerName: string | null; otherPath: string | null }
  /** The drive's folders are another family's. Nothing is written to it. */
  | { status: 'conflict'; reason: 'wrong-kind'; looksLike: DriveFamily; ownerName: null; otherPath: null };

function localProbe(profileId: string, localPath: string): TelescopeTransport {
  return {
    id: 'bind-probe', profileId, kind: 'local', priority: 50, hostname: '', shareName: '', username: '', password: '',
    localPath, lastSeenAt: null, createdAt: new Date().toISOString(),
  };
}

/**
 * Pair the telescope with the drive at `localPath`. Called when someone picks a USB drive for a telescope: the drive
 * gets the telescope's ID (or the telescope takes the drive's, if it has none yet), and from then on the two are
 * recognized wherever the drive mounts.
 *
 * Never silently re-pairs: a drive that already belongs to another telescope, or a telescope already paired with a
 * different drive, comes back as a conflict. `replace` is the person saying they have swapped the drive.
 */
export async function bindProfileToDrive(
  profile: TelescopeProfile,
  localPath: string,
  opts: { replace?: boolean } = {},
): Promise<BindResult> {
  if (!profile.trackDeviceIdentity) return { status: 'unmarked', reason: 'tracking-off' };
  if (!localPath || !fs.existsSync(localPath)) return { status: 'unmarked', reason: 'missing' };

  const { hasOwnFolders, looksLike } = await inspectDriveFor(localPath, profile.kind);
  if (looksLike) return { status: 'conflict', reason: 'wrong-kind', looksLike, ownerName: null, otherPath: null };
  // A blank drive is not marked even when picked: the first import after the telescope has written its folders does it.
  if (hasOwnFolders === false) return { status: 'unmarked', reason: 'no-telescope-folders' };

  const probe = localProbe(profile.id, localPath);
  const existing = await readIdentity(probe);
  // A mark naming a telescope of another family was written by mistake (its drive path was reused), so it is replaced.
  const claimant = existing ? getProfileByDeviceId(existing.deviceId) : null;
  const mistaken = !!claimant && claimant.id !== profile.id && !!(await foreignDriveFamily(localPath, claimant.kind));

  if (existing && !mistaken) {
    const owner = getProfileByDeviceId(existing.deviceId);
    if (owner && owner.id !== profile.id) {
      return { status: 'conflict', reason: 'other-telescope', ownerName: owner.name, otherPath: null };
    }
    if (owner) return { status: 'paired', deviceId: existing.deviceId, wrote: false };
    if (profile.deviceId && profile.deviceId !== existing.deviceId && !opts.replace) {
      return { status: 'conflict', reason: 'different-drive', ownerName: null, otherPath: null };
    }
    setProfileDeviceId(profile.id, existing.deviceId);
    return { status: 'paired', deviceId: existing.deviceId, wrote: false };
  }

  // Nothing on the drive yet. If this telescope's ID is already on another plugged-in drive, writing it here too would
  // leave two drives claiming to be one telescope, which is the confusion this exists to remove.
  let deviceId = profile.deviceId ?? undefined;
  if (deviceId) {
    const drives = await detectDrives();
    // Compared by volume: a path inside `ASIAir/` and the volume around it are the same drive.
    const others = drives.filter(d => !sameDirectory(identityRootOf(drivePathOf(d)), identityRootOf(localPath)));
    const elsewhere = await findMarkedDrive(others, profile, deviceId);
    if (elsewhere) {
      if (!opts.replace) {
        return { status: 'conflict', reason: 'telescope-paired-elsewhere', ownerName: profile.name, otherPath: drivePathOf(elsewhere) };
      }
      deviceId = undefined; // Replacing: the new drive gets a fresh ID, and the telescope takes it below.
    }
  }

  const write = mistaken ? writeIdentity : writeIdentityIfMissing;
  const written = await write(probe, { model: profile.model, deviceId });
  if (written.readonly) return { status: 'unmarked', reason: 'read-only' };
  setProfileDeviceId(profile.id, written.identity.deviceId);
  invalidateActiveTransportCache(profile.id);
  return { status: 'paired', deviceId: written.identity.deviceId, wrote: written.wrote };
}

/** The telescope a drive's mark names, unless the drive's folders show the mark is a mistake. */
export async function ownerOfDriveMark(deviceId: string, localPath: string): Promise<TelescopeProfile | null> {
  const owner = getProfileByDeviceId(deviceId);
  if (!owner || (await foreignDriveFamily(localPath, owner.kind))) return null;
  return owner;
}

/**
 * Whether a drive can be given to a telescope that does not exist yet. A drive of another family, or one that carries
 * another telescope's ID, is refused; an unmarked or unreadable drive passes. Read-only: nothing is written.
 */
export async function checkDriveForNewProfile(
  localPath: string,
  kind?: TelescopeProfile['kind'],
): Promise<Extract<BindResult, { status: 'conflict' }> | null> {
  if (!localPath || !fs.existsSync(localPath)) return null;
  const looksLike = kind ? await foreignDriveFamily(localPath, kind) : null;
  if (looksLike) return { status: 'conflict', reason: 'wrong-kind', looksLike, ownerName: null, otherPath: null };
  const existing = await readIdentity(localProbe('new-profile', localPath));
  if (!existing) return null;
  const owner = await ownerOfDriveMark(existing.deviceId, localPath);
  return owner ? { status: 'conflict', reason: 'other-telescope', ownerName: owner.name, otherPath: null } : null;
}

/** For tests: forget the scan throttle and what it found. */
export function resetDriveBindingScan(): void {
  lastScanAt = 0;
  inFlight = null;
  currentRemapped = new Map();
  currentBlocked = new Set();
  currentPresent = '';
  setDriveBindings({ remapped: new Map(), blocked: new Map() });
}
