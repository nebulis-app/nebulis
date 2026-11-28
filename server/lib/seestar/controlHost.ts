/**
 * A control address may be a LAN name, a private address or this machine. A public address is refused: the server would otherwise
 * connect wherever an admin (or a stolen admin token) points it on 4700/4800, and a DHCP address can be reused by a stranger.
 *
 * `NEBULIS_ALLOW_REMOTE_CONTROL=1` is the escape hatch for the rare setup that really needs a public control address.
 */
import net from 'node:net';

function isPrivateV4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(p => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts;
  return a === 10
    || a === 127
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 169 && b === 254)
    || (a === 100 && b >= 64 && b <= 127);
}

function isPrivateV6(ip: string): boolean {
  const lower = ip.toLowerCase();
  return lower === '::1'
    || lower.startsWith('fc') || lower.startsWith('fd')
    || lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb');
}

/** True when the address is a hostname, loopback, or a private/link-local address. */
export function isPrivateControlHost(host: string): boolean {
  const clean = host.trim().replace(/^\[|\]$/g, '').split('%')[0];
  const family = net.isIP(clean);
  if (family === 4) return isPrivateV4(clean);
  if (family === 6) return isPrivateV6(clean);
  // A name (including .local) is left to DNS; refusing names would break every mDNS setup.
  return clean.length > 0;
}

/** The refusal for a public control address, or null when the address is acceptable. */
export function controlHostRefusal(host: string): string | null {
  if (process.env.NEBULIS_ALLOW_REMOTE_CONTROL === '1') return null;
  if (isPrivateControlHost(host)) return null;
  return `${host} is a public address. Nebulis only controls telescopes on the local network. Set NEBULIS_ALLOW_REMOTE_CONTROL=1 on the server if this is intentional.`;
}
