/**
 * LAN address detection shared by UDP discovery and QR enrollment.
 *
 * Prefers 192.168/10.x addresses; Docker bridge addresses (172.16-31.x) are a
 * last resort because they're rarely reachable from other devices on the LAN.
 */
import fs from 'fs';
import os from 'os';

/** True inside a Docker or Podman container (both drop a marker file at the root). */
export function isRunningInContainer(): boolean {
  return fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv');
}

/**
 * The port clients should connect to. In Docker the container's PORT is not
 * the port on the host when the compose file maps a different host side
 * (`9090:8080`). PUBLISHED_PORT names it by hand; otherwise `learned` is the
 * port the web app was last opened on (server/lib/publishedPort.ts). Anything
 * that is not a valid port falls back to the port the server listens on.
 */
export function getAdvertisedPort(
  listenPort: number,
  env: NodeJS.ProcessEnv = process.env,
  learned: number | null = null,
): number {
  const raw = env.PUBLISHED_PORT?.trim();
  if (raw && /^\d+$/.test(raw)) {
    const published = Number(raw);
    if (published >= 1 && published <= 65535) return published;
  }
  return learned ?? listenPort;
}

/**
 * The host the discovery reply names. ADVERTISED_HOST always wins. Inside a
 * container without it, the only addresses visible are the bridge network's,
 * which no other device can reach, so the reply names none: the apps read the
 * server's address from the reply's source IP, which Docker rewrites to the
 * host's LAN address.
 */
export function getAdvertisedHost(
  env: NodeJS.ProcessEnv = process.env,
  inContainer: boolean = isRunningInContainer(),
): string | null {
  const explicit = env.ADVERTISED_HOST?.trim();
  if (explicit) return explicit;
  if (inContainer) return null;
  return getLanIP();
}

export function getLanIP(): string | null {
  const allPrivate: Array<{ ip: string; priority: number }> = [];
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const addr of iface ?? []) {
      if (addr.family !== 'IPv4' || addr.internal) continue;
      const [a, b] = addr.address.split('.').map(Number);
      if (a === 192 && b === 168) allPrivate.push({ ip: addr.address, priority: 0 });
      else if (a === 10) allPrivate.push({ ip: addr.address, priority: 1 });
      else if (a === 172 && b >= 16 && b <= 31) allPrivate.push({ ip: addr.address, priority: 2 });
    }
  }
  allPrivate.sort((a, b) => a.priority - b.priority);
  return allPrivate[0]?.ip ?? null;
}

/** True for hostnames that only resolve on the server box itself. */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

/**
 * True when a request's socket comes from this same machine: loopback, or one
 * of the machine's own interface addresses (a browser on the server box that
 * opened it by LAN IP). Reads the raw socket address, never X-Forwarded-For,
 * so it cannot be spoofed and a reverse proxy or Docker port mapping reads as
 * "another machine" — which is the right answer there, since a container sees
 * a different filesystem than the browser's host.
 */
export function isSameMachineAddress(remote: string | undefined): boolean {
  if (!remote) return false;
  const addr = remote.replace(/^::ffff:/, '');
  if (addr === '127.0.0.1' || addr === '::1') return true;
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const a of iface ?? []) {
      if (a.address === addr) return true;
    }
  }
  return false;
}
