/**
 * Library import: turning a raw transport error into words a person can act on.
 * Split out of import.ts; behavior unchanged.
 */
import type { TelescopeProfile } from '../telescopes.js';
import { deviceNoun, isGenericShare, offlineAdvice } from '../deviceWording.js';

/**
 * Rewrite raw transport/network errors into something a user can act on.
 * Keeps the underlying message visible at the end so support can still see
 * the original signal, but leads with what went wrong and what to try next.
 *
 * Exported for tests: the wording differs per device kind and is the whole
 * point of the function, so it is worth pinning. Production callers reach it
 * through the import pipeline below.
 */
export function friendlyImportError(err: unknown, profile: TelescopeProfile | null): string {
  const raw = err instanceof Error ? err.message : 'Import failed.';
  // A custom SMB share is a NAS or a PC, not a telescope. Advice about power,
  // Wi-Fi, and booting is wrong for it, so the wording follows the kind.
  const generic = isGenericShare(profile?.kind);
  const name = profile?.name ?? `the ${deviceNoun(profile?.kind)}`;
  const host = profile?.hostname || profile?.localPath || '';
  const lower = raw.toLowerCase();
  if (lower.includes('econnrefused') || lower.includes('connection refused')) {
    return `${name} refused the connection${host ? ` at ${host}` : ''}. `
      + (generic
        ? 'Check that it is on, that SMB sharing is enabled, and that nothing is blocking port 445.'
        : 'Check that the telescope is powered on, on the same network, and that file sharing is enabled.');
  }
  if (lower.includes('etimedout') || lower.includes('timed out') || lower.includes('timeout')) {
    return `${name} did not respond${host ? ` at ${host}` : ''}. `
      + (generic
        ? 'Check the address is right and that the server is on.'
        : 'Confirm it is powered on and connected to your network, then try again.');
  }
  if (lower.includes('enotfound') || lower.includes('eai_again') || lower.includes('getaddrinfo') || lower.includes('host not found')) {
    return `Could not find ${name}${host ? ` at ${host}` : ''}. Check the hostname or IP address in Settings, Hardware.`;
  }
  if (lower.includes('smbclient is not installed')) {
    return 'The server is missing the smbclient program it needs to read SMB shares. '
      + 'Install the samba client package on the host (the official Docker image already includes it).';
  }
  if (lower.includes('ehostunreach') || lower.includes('enetunreach') || lower.includes('host is down')) {
    return `${name} is not reachable on the network. ${offlineAdvice(profile?.kind)}`;
  }
  if (
    lower.includes('nt_status_logon_failure') || lower.includes('logon_failure')
    || lower.includes('access denied') || lower.includes('nt_status_access_denied')
    || lower.includes('authentication failed') || lower.includes('session setup failed')
    || lower.includes('bad password') || lower.includes('wrong password')
  ) {
    return `${name} refused the login. Open Settings, Hardware, ${name}, and check the SMB username and password. `
      + 'A share that only allows guests needs the username and password fields left blank.';
  }
  if (lower.includes('smb protocol negotiation failed') || lower.includes('nt_status_connection_reset')) {
    return `${name} answered but would not agree on an SMB protocol version. `
      + 'The share may require SMB1, or a minimum of SMB2/SMB3 that the other end does not offer. Check its SMB settings.';
  }
  if (lower.includes('nt_status_bad_network_name') || lower.includes('bad_network_name')) {
    return generic
      ? `${name} has no share by that name. Open Settings, Hardware, ${name}, and check the SMB share name.`
      : `${name} does not expose the expected file share. Make sure the telescope is fully booted and SMB sharing is on.`;
  }
  if (lower.includes('failed to connect to smb') || lower.includes('smb connection')) {
    // The raw reason was too generic for smbclient to classify (it lands here
    // as "SMB connection failed: Connection failed"). The host answered enough
    // for smbclient to run, so this is a share/credential/protocol problem, not
    // a power or network one. Keep the raw tail so support can still see it.
    return `${name}${host ? ` at ${host}` : ''} answered but the SMB share could not be opened. `
      + `Check the SMB share name, username, and password in Settings, Hardware. (${raw})`;
  }
  if (lower.includes('enoent') || lower.includes('no such file') || lower.includes('not a directory')) {
    return `Could not read from ${name}. The expected folder is missing. If this is a USB-mounted Dwarf, make sure the drive is connected.`;
  }
  return raw;
}
