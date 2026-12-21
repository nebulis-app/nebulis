import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';

/**
 * Every call Nebulis makes to a plugin (its manifest, its health path, its events) goes through here. The host is resolved once, every
 * address it resolves to must be allowed, and the connection is pinned to the address checked, so a DNS answer that
 * changes between the check and the connection (rebinding) cannot reach another machine. Redirects are never followed.
 *
 * Private and loopback addresses (a plugin on this machine or the local network) are allowed only when the admin ticked
 * "Allow local network" for that plugin. Link-local (cloud metadata), multicast and unspecified addresses are never allowed.
 */

export type AddressKind = 'public' | 'local' | 'blocked';

export class PluginFetchError extends Error {
  constructor(public readonly code: 'BAD_URL' | 'LOCAL_NETWORK' | 'BLOCKED_ADDRESS' | 'DNS' | 'REDIRECT' | 'HTTP' | 'TIMEOUT' | 'TOO_LARGE' | 'NOT_JSON' | 'NETWORK', message: string) {
    super(message);
    this.name = 'PluginFetchError';
  }
}

function v4Kind(ip: string): AddressKind {
  const [a, b] = ip.split('.').map(Number);
  if (a === 0 || a >= 224) return 'blocked';                       // unspecified, multicast, reserved, broadcast
  if (a === 169 && b === 254) return 'blocked';                     // link-local, cloud metadata
  if (a === 127 || a === 10) return 'local';
  if (a === 172 && b >= 16 && b <= 31) return 'local';
  if (a === 192 && b === 168) return 'local';
  if (a === 100 && b >= 64 && b <= 127) return 'local';             // carrier-grade NAT, Tailscale
  return 'public';
}

/** Expands an IPv6 address to its 8 groups. */
function v6Groups(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const pct = s.indexOf('%');
  if (pct >= 0) s = s.slice(0, pct);
  let tail: number[] = [];
  const v4 = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const p = v4[1].split('.').map(Number);
    tail = [(p[0] << 8) | p[1], (p[2] << 8) | p[3]];
    s = s.slice(0, -v4[1].length).replace(/:$/, '') || ':';
    if (s === ':') s = '::';
  }
  const [head, rest] = s.split('::');
  const h = head ? head.split(':').filter(Boolean).map(x => parseInt(x, 16)) : [];
  const t = rest !== undefined ? (rest ? rest.split(':').filter(Boolean).map(x => parseInt(x, 16)) : []) : [];
  const missing = 8 - h.length - t.length - tail.length;
  if (rest === undefined && missing !== 0) return null;
  if (missing < 0) return null;
  return [...h, ...Array(rest === undefined ? 0 : missing).fill(0), ...t, ...tail];
}

export function addressKind(ip: string): AddressKind {
  if (net.isIPv4(ip)) return v4Kind(ip);
  if (!net.isIPv6(ip)) return 'blocked';
  const g = v6Groups(ip);
  if (!g || g.length !== 8) return 'blocked';
  const embedded = () => `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return v4Kind(embedded());   // ::ffff:a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every(x => x === 0)) return v4Kind(embedded()); // NAT64
  if (g.every(x => x === 0)) return 'blocked';                                             // ::
  if (g.slice(0, 7).every(x => x === 0) && g[7] === 1) return 'local';                     // ::1
  if ((g[0] & 0xfe00) === 0xfc00) return 'local';                                          // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return 'blocked';                                        // link-local
  if ((g[0] & 0xff00) === 0xff00) return 'blocked';                                        // multicast
  return 'public';
}

export interface PluginFetchOptions {
  allowLocalNetwork: boolean;
  timeoutMs?: number;
  maxBytes?: number;
  /** GET by default. */
  method?: 'GET' | 'POST';
  /** Sent as is, with its own Content-Length. */
  body?: string;
  headers?: Record<string, string>;
}

interface Target { url: URL; address: string; family: 4 | 6 }

/** Parses and resolves `raw`; throws unless every address it resolves to may be called. */
export async function resolveTarget(raw: string, allowLocalNetwork: boolean): Promise<Target> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new PluginFetchError('BAD_URL', 'Not a valid URL.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new PluginFetchError('BAD_URL', 'Only http and https URLs are allowed.');
  if (url.username || url.password) throw new PluginFetchError('BAD_URL', 'A URL with a user name or password is not allowed.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: { address: string; family: number }[];
  if (net.isIP(host)) {
    addresses = [{ address: host, family: net.isIP(host) }];
  } else {
    try { addresses = await dns.lookup(host, { all: true, verbatim: true }); } catch {
      throw new PluginFetchError('DNS', `Could not find ${host}.`);
    }
    if (!addresses.length) throw new PluginFetchError('DNS', `Could not find ${host}.`);
  }
  for (const a of addresses) {
    const kind = addressKind(a.address);
    if (kind === 'blocked') throw new PluginFetchError('BLOCKED_ADDRESS', `${host} points to an address Nebulis never calls.`);
    if (kind === 'local' && !allowLocalNetwork) {
      throw new PluginFetchError('LOCAL_NETWORK', `${host} is on this machine or the local network. Allow the local network for this plugin to reach it.`);
    }
  }
  return { url, address: addresses[0].address, family: addresses[0].family === 6 ? 6 : 4 };
}

export interface RawResponse { status: number; body: Buffer; contentType: string; ms: number }

/** One call to a plugin, through the guard. `timeoutMs` bounds the whole call, connection to last byte. */
export async function pluginRequest(raw: string, opts: PluginFetchOptions): Promise<RawResponse> {
  return request(raw, opts);
}

async function request(raw: string, opts: PluginFetchOptions): Promise<RawResponse> {
  const target = await resolveTarget(raw, opts.allowLocalNetwork);
  const timeoutMs = opts.timeoutMs ?? 5000;
  const maxBytes = opts.maxBytes ?? 256 * 1024;
  const started = Date.now();
  const client = target.url.protocol === 'https:' ? https : http;
  return new Promise<RawResponse>((resolveRaw, rejectRaw) => {
    // The socket timeout below only catches a silent plugin; this one bounds a slow trickle too.
    const deadline = setTimeout(() => {
      req.destroy();
      rejectRaw(new PluginFetchError('TIMEOUT', `The plugin did not answer within ${Math.round(timeoutMs / 1000)} s.`));
    }, timeoutMs);
    const resolve = (v: RawResponse) => { clearTimeout(deadline); resolveRaw(v); };
    const reject = (e: unknown) => { clearTimeout(deadline); rejectRaw(e); };
    const body = opts.body === undefined ? null : Buffer.from(opts.body, 'utf8');
    const req = client.request(target.url, {
      method: opts.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Nebulis-Plugins/1',
        ...(opts.headers ?? {}),
        ...(body ? { 'Content-Length': String(body.length) } : {}),
      },
      timeout: timeoutMs,
      // Pinned to the address checked above.
      lookup: (_host, options, cb) => {
        const all = (options as { all?: boolean }).all;
        if (all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [{ address: target.address, family: target.family }]);
        else cb(null, target.address, target.family);
      },
    }, res => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400) {
        res.resume();
        reject(new PluginFetchError('REDIRECT', `The plugin answered with a redirect (${status}); redirects are not followed.`));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > maxBytes) {
          req.destroy();
          reject(new PluginFetchError('TOO_LARGE', 'The plugin sent more than Nebulis reads.'));
          return;
        }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status, body: Buffer.concat(chunks), contentType: String(res.headers['content-type'] ?? ''), ms: Date.now() - started }));
      res.on('error', err => reject(new PluginFetchError('NETWORK', err.message)));
    });
    req.on('timeout', () => { req.destroy(); reject(new PluginFetchError('TIMEOUT', `The plugin did not answer within ${Math.round(timeoutMs / 1000)} s.`)); });
    req.on('error', err => reject(err instanceof PluginFetchError ? err : new PluginFetchError('NETWORK', err.message)));
    req.end(body ?? undefined);
  });
}

/** GETs a JSON document from a plugin. */
export async function fetchPluginJson(url: string, opts: PluginFetchOptions): Promise<unknown> {
  const res = await request(url, opts);
  if (res.status < 200 || res.status >= 300) throw new PluginFetchError('HTTP', `The plugin answered ${res.status}.`);
  try { return JSON.parse(res.body.toString('utf8')); } catch {
    throw new PluginFetchError('NOT_JSON', 'The plugin did not answer with JSON.');
  }
}

/** Calls a plugin's health path: up when it answers 2xx. */
export async function probePlugin(url: string, opts: PluginFetchOptions): Promise<{ ok: boolean; status: number; ms: number }> {
  const res = await request(url, { ...opts, maxBytes: opts.maxBytes ?? 16 * 1024 });
  return { ok: res.status >= 200 && res.status < 300, status: res.status, ms: res.ms };
}

/** POSTs a body to a plugin and returns its status; the answer's body is read (up to 1 MB) and dropped. */
export async function postToPlugin(url: string, body: string, headers: Record<string, string>, opts: PluginFetchOptions): Promise<{ status: number; ms: number }> {
  const res = await request(url, { ...opts, method: 'POST', body, headers, maxBytes: opts.maxBytes ?? 1024 * 1024 });
  return { status: res.status, ms: res.ms };
}
