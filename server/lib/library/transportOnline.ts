/**
 * Is a telescope reachable right now? Asked by the auto-import scheduler before it claims the
 * library lock, so a telescope that is switched off is a quiet skip and not a failed import.
 *
 * A failed run writes a Sync History row, a system-log error and an `import.failed` push alert.
 * Telescopes are off most of every day, so an offline scope on a 60-minute schedule used to raise
 * all three about once an hour. Only a failure after the connection was made is worth that.
 *
 * Cheap on purpose: a USB path check or one bounded TCP connect (the port the transport really
 * uses), no login and no listing. A profile can carry several transports; one reachable is enough,
 * because the import picks the best available one itself.
 */
import fs from 'fs';
import { getTransportsForProfile } from '../telescopeTransports.js';
import type { TelescopeProfile } from '../telescopes.js';
import { tcpProbe, SMB_PORT } from '../smbReachability.js';
import { parseFtpHost } from '../smb.ftp.js';
import { withTimeout } from '../libraryPath.js';
import { refreshDriveBindings } from '../driveBindings.js';
import { driveBlockFor, isClaimable, remappedPathFor } from '../driveBindingState.js';

const PROBE_TIMEOUT_MS = 2_000;
/** With nothing at the saved path, how often to look for the drive elsewhere. Listing drives starts PowerShell on Windows. */
const MOVED_DRIVE_SCAN_MS = 5 * 60_000;

interface Target {
  /** Null for a profile with only its legacy connection fields. */
  transportId: string | null;
  kind: 'smb' | 'ftp' | 'local';
  hostname: string;
  localPath: string;
}

/** The profile's transports, or its own legacy connection fields when it has none. */
function targetsFor(profile: TelescopeProfile): Target[] {
  const transports = getTransportsForProfile(profile.id);
  if (transports.length > 0) {
    return transports
      .filter(t => !t.decryptFailed)
      .map(t => ({ transportId: t.id, kind: t.kind, hostname: t.hostname, localPath: t.localPath }));
  }
  const kind = profile.connectionType === 'local' ? 'local' : profile.connectionType === 'ftp' ? 'ftp' : 'smb';
  return [{ transportId: null, kind, hostname: profile.hostname, localPath: profile.localPath }];
}

async function pathPresent(p: string): Promise<boolean> {
  try {
    await withTimeout(fs.promises.stat(p), PROBE_TIMEOUT_MS);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the telescope's own drive is plugged in, at its saved path or wherever it is mounted now. Another telescope's
 * drive or a blank card at that path is not it. A drive only a person can settle ("Use this drive") counts as here, so
 * the import runs and says so.
 */
async function driveOnline(target: Target): Promise<boolean> {
  if (!target.localPath) return false;
  const present = await pathPresent(target.localPath);
  if (!target.transportId) return present;
  await refreshDriveBindings(present ? {} : { maxAgeMs: MOVED_DRIVE_SCAN_MS });
  const moved = remappedPathFor(target.transportId);
  if (moved) return pathPresent(moved);
  const block = driveBlockFor(target.transportId);
  return present && (!block || isClaimable(block));
}

async function targetOnline(target: Target): Promise<boolean> {
  if (target.kind === 'local') return driveOnline(target);
  if (!target.hostname) return false;
  if (target.kind === 'ftp') {
    const { host, port } = parseFtpHost(target.hostname);
    return (await tcpProbe(host, port, PROBE_TIMEOUT_MS)) !== null;
  }
  return (await tcpProbe(target.hostname, SMB_PORT, PROBE_TIMEOUT_MS)) !== null;
}

/** True when at least one of the profile's transports answers. Never throws. */
export async function isProfileOnline(profile: TelescopeProfile): Promise<boolean> {
  try {
    const results = await Promise.all(targetsFor(profile).map(targetOnline));
    return results.some(Boolean);
  } catch {
    // Not knowing is not the same as offline: let the import run and report what really happens.
    return true;
  }
}
