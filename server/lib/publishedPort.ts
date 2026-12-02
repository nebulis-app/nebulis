/**
 * The host port a Docker container is reachable on, learned from the web app's own visits.
 *
 * A container only knows the port it listens on (PORT, 8080 in the image). When the compose
 * file maps another host port (`8095:8080`), discovery would hand out 8080, which on that host
 * may belong to something else entirely. The container cannot ask Docker without the Docker
 * socket, but every browser visit says it: `Host: 192.168.1.12:8095`. That port is noted
 * from a signed-in admin's requests only (anyone who reaches the port can write any Host
 * header, and this decides where discovery sends the apps),
 * saved to `{DATA_DIR}/.published-port` so it survives a restart, and advertised.
 *
 * Only an IP address, `localhost` or a `.local` name with an explicit port counts. A reverse
 * proxy on a domain name (or on 80/443 with no port in Host) never changes it. A request
 * addressed to the container itself is ignored: the image's healthcheck calls
 * 127.0.0.1:8080 every 30 s, and a proxy in another container may call the container's own
 * IP, and both name the container's port, not the host's. PUBLISHED_PORT still wins over
 * anything learned (`getAdvertisedPort`).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { DATA_DIR } from './paths.js';

const FILE_NAME = '.published-port';

let learned: number | null | undefined;
let lastHostSeen: string | undefined;

let ownCache: Set<string> | undefined;

/** The container's own addresses. Read once: a container keeps its interfaces for life. */
function ownAddresses(): Set<string> {
  if (ownCache) return ownCache;
  ownCache = new Set<string>();
  for (const iface of Object.values(os.networkInterfaces())) {
    for (const a of iface ?? []) ownCache.add(a.address);
  }
  return ownCache;
}

function isLoopback(address: string): boolean {
  const a = address.replace(/^::ffff:/, '');
  return a === '::1' || a.startsWith('127.');
}

/**
 * The port a request's Host header names, when the rules above accept it, or null.
 * `remoteAddress` is the socket's peer; `own` the container's own addresses.
 */
export function publishedPortFromRequest(
  host: string | undefined,
  remoteAddress: string | undefined,
  own: Set<string> = ownAddresses(),
): number | null {
  if (!host) return null;
  if (remoteAddress && isLoopback(remoteAddress)) return null;
  const match = /^(\d{1,3}(?:\.\d{1,3}){3}|localhost|[a-z0-9-]+\.local):(\d{1,5})$/i.exec(host.trim());
  if (!match) return null;
  const name = match[1];
  if (isLoopback(name) || own.has(name)) return null;
  const port = Number(match[2]);
  return port >= 1 && port <= 65535 ? port : null;
}

function filePath(): string {
  return path.join(DATA_DIR, FILE_NAME);
}

/** The port learned from a visit, read from disk once. */
export function getLearnedPublishedPort(): number | null {
  if (learned !== undefined) return learned;
  learned = null;
  try {
    const raw = fs.readFileSync(filePath(), 'utf8').trim();
    const port = Number(raw);
    if (/^\d+$/.test(raw) && port >= 1 && port <= 65535) learned = port;
  } catch {
    // No file yet: nothing learned.
  }
  return learned;
}

/**
 * Notes the port from a request. Called for every request, so it compares against the last
 * Host seen first and only touches the disk when the port really changes.
 */
export function notePublishedPort(host: string | undefined, remoteAddress: string | undefined): void {
  if (host === lastHostSeen) return;
  const port = publishedPortFromRequest(host, remoteAddress);
  if (port === null) return;
  lastHostSeen = host;
  if (port === getLearnedPublishedPort()) return;
  learned = port;
  console.log(`  UDP discovery: learned host port ${port} from a web app visit (${host}); discovery now hands out this port`);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(filePath(), String(port));
  } catch {
    // Still advertised for this run; it is learned again on the next visit after a restart.
  }
}

/** Mounted after apiAuth, which is what sets `userRole`. */
export function learnPublishedPort(req: Request, _res: Response, next: NextFunction): void {
  if (req.userRole === 'admin') notePublishedPort(req.headers.host, req.socket.remoteAddress);
  next();
}

/** Test-only: forget the cached value so a fresh file is read. */
export function _resetPublishedPortForTests(): void {
  learned = undefined;
  lastHostSeen = undefined;
}
