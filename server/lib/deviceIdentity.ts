/**
 * Device identity via a hidden `.nebulis.dat` file at the share root.
 *
 * Why share root and not MyWorks/: `MyWorks/` is owned by the telescope
 * firmware and could be wiped or restructured on a firmware update; the
 * share root is more stable. The same relative path maps cleanly to both
 * `\\<host>\EMMC Images\.nebulis.dat` (SMB) and `/Volumes/<name>/.nebulis.dat`
 * (USB), so the same dispatcher call works for either transport.
 *
 * Failure modes: read-only mounts and SMB shares that reject writes return
 * `{ wrote: false, readonly: true }` from writeIdentityIfMissing — the caller
 * falls back to hostname/localPath as a weak identity hint. We never throw
 * on identity-write failure; the import pipeline must keep working.
 */
import { randomUUID } from 'crypto';
import path from 'path';
import { smbGetFile, smbListDir, smbPutFile } from './smb.js';
import { getAppVersion } from './appVersion.js';
import { parseJsonRecord } from './typeGuards.js';
import type { TelescopeTransport, TransportKind } from './telescopeTransports.js';

export interface DeviceIdentity {
  deviceId: string;
  createdAt: string;
  model: string;
  appVersion: string;
}

const IDENTITY_FILE = '.nebulis.dat';
const MAX_IDENTITY_BYTES = 8192;

const ASIAIR_USB_FOLDER = 'asiair';

/**
 * Where a USB telescope's identity file lives. An ASIAIR stick keeps its pictures under `ASIAir/`, and a telescope's path may point
 * at that folder or at the volume around it (the web drive picker and the Mac use different ones). The file always belongs at the
 * volume root, so both ways of pointing at the stick read and write the same one.
 */
export function identityRootOf(localPath: string): string {
  const trimmed = localPath.replace(/(?<![\\/])[\\/]+$/, '');
  return path.basename(trimmed).toLowerCase() === ASIAIR_USB_FOLDER ? path.dirname(trimmed) : localPath;
}

/** The same transport, pointed at the folder its identity file belongs in. Only a USB path inside `ASIAir/` moves. */
function atIdentityRoot(t: TelescopeTransport): TelescopeTransport {
  if (t.kind !== 'local' || !t.localPath) return t;
  const root = identityRootOf(t.localPath);
  return root === t.localPath ? t : { ...t, localPath: root };
}

/** Adapt a TelescopeTransport to the partial-profile shape that smb.ts accepts. */
function transportToProfile(t: TelescopeTransport): {
  connectionType: TransportKind;
  hostname: string;
  shareName: string;
  username: string;
  password: string;
  localPath: string;
} {
  return {
    connectionType: t.kind,
    hostname: t.hostname,
    shareName: t.shareName,
    username: t.username,
    password: t.password,
    localPath: t.localPath,
  };
}

const MAX_DEVICE_ID_LENGTH = 128;

function parseIdentity(buf: Buffer): DeviceIdentity | null {
  // The file comes off the telescope's own storage, so it is untrusted input:
  // parseJsonRecord covers both bad JSON and valid-JSON-that-isn't-an-object.
  const r = parseJsonRecord(buf.toString('utf8'));
  if (!r) return null;
  // Same rules as the Mac app's reader: an ID is required and bounded, `createdAt` is not.
  if (typeof r.deviceId !== 'string' || r.deviceId.length === 0 || r.deviceId.length > MAX_DEVICE_ID_LENGTH) return null;
  return {
    deviceId: r.deviceId,
    createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
    model: typeof r.model === 'string' ? r.model : 'unknown',
    appVersion: typeof r.appVersion === 'string' ? r.appVersion : '0.0.0',
  };
}

export async function readIdentity(transport: TelescopeTransport): Promise<DeviceIdentity | null> {
  const home = atIdentityRoot(transport);
  const found = await readIdentityAt(home);
  if (found || home === transport) return found;
  // A stick marked while the file was still written inside `ASIAir/` keeps that file.
  return readIdentityAt(transport);
}

async function readIdentityAt(transport: TelescopeTransport): Promise<DeviceIdentity | null> {
  const profile = transportToProfile(transport);
  try {
    const buf = await smbGetFile(IDENTITY_FILE, MAX_IDENTITY_BYTES, profile);
    if (buf.length === 0) return null;
    const id = parseIdentity(buf);
    if (id === null) {
      console.warn(`[deviceIdentity] .nebulis.dat on transport ${transport.id} is unparseable; treating as missing`);
    }
    return id;
  } catch {
    // File missing, share unreachable, or local path absent — all treated the
    // same here. The caller decides whether to write a fresh identity.
    return null;
  }
}

/**
 * Read the device's `.nebulis.dat`. If it exists, return its identity. If
 * not, generate a fresh UUID, write the file, and return the new identity.
 * On write failure, return the would-be identity with `wrote: false,
 * readonly: true` so the caller can stamp the profile in-memory without
 * crashing.
 */
export async function writeIdentityIfMissing(
  transport: TelescopeTransport,
  fallback: { model: string; deviceId?: string },
): Promise<{ identity: DeviceIdentity; wrote: boolean; readonly: boolean }> {
  const existing = await readIdentity(transport);
  if (existing) {
    return { identity: existing, wrote: false, readonly: false };
  }
  // A read that failed looks the same as no file. Writing then would replace the device's ID with another, and its own
  // telescope would be refused from that day on, so a file that is there but does not open is left as it is.
  if (await identityFileUnreadable(atIdentityRoot(transport))) {
    console.warn(`[deviceIdentity] .nebulis.dat on transport ${transport.id} is there but could not be read; leaving it alone`);
    return { identity: newIdentity(fallback), wrote: false, readonly: true };
  }
  return writeIdentity(transport, fallback);
}

/** True when the storage lists an identity file that will not open, or cannot be listed to find out. */
async function identityFileUnreadable(home: TelescopeTransport): Promise<boolean> {
  const profile = transportToProfile(home);
  try {
    const listed = (await smbListDir('', profile)).some(e => e.name.toLowerCase() === IDENTITY_FILE);
    if (!listed) return false;
  } catch {
    return true;
  }
  // Listed and readable means its contents are damaged, which a rewrite repairs.
  return smbGetFile(IDENTITY_FILE, MAX_IDENTITY_BYTES, profile).then(() => false, () => true);
}

function newIdentity(fallback: { model: string; deviceId?: string }): DeviceIdentity {
  return {
    // A telescope that already has an ID (stamped over Wi-Fi) hands the same one to its USB drive, which is the same
    // storage, so the two connections name one device.
    deviceId: fallback.deviceId ?? randomUUID(),
    createdAt: new Date().toISOString(),
    model: fallback.model,
    appVersion: getAppVersion(),
  };
}

/** Write an ID, over any already there. Only for storage that is unmarked or carries a mark known to be mistaken. */
export async function writeIdentity(
  transport: TelescopeTransport,
  fallback: { model: string; deviceId?: string },
): Promise<{ identity: DeviceIdentity; wrote: boolean; readonly: boolean }> {
  const identity = newIdentity(fallback);
  const buf = Buffer.from(JSON.stringify(identity, null, 2), 'utf8');
  const profile = transportToProfile(atIdentityRoot(transport));
  try {
    await smbPutFile(IDENTITY_FILE, buf, profile);
    return { identity, wrote: true, readonly: false };
  } catch (err) {
    console.warn(
      `[deviceIdentity] Could not write .nebulis.dat on transport ${transport.id}: ${err instanceof Error ? err.message : err}`,
    );
    return { identity, wrote: false, readonly: true };
  }
}
