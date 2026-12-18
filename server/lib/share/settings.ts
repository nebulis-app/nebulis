/** The sharing switch, the public address and which requests may only see share pages. */
import type { IncomingHttpHeaders } from 'http';
import { getShareSettings } from './store.js';
import { getAdvertisedHost, isLoopbackHost } from '../lanAddress.js';

/** `NEBULIS_SHARING=off` removes the feature whatever the settings say. */
export function sharingAvailable(): boolean {
  return (process.env.NEBULIS_SHARING ?? '').trim().toLowerCase() !== 'off';
}

export function sharingOn(): boolean {
  return sharingAvailable() && getShareSettings().enabled;
}

/**
 * The owner's public address, cleaned: http or https, no login, query or
 * fragment, no trailing slash. A bare domain is taken as https. '' stays ''.
 * Null when it is not an address.
 */
export function normalizePublicUrl(input: string): string | null {
  const raw = input.trim();
  if (raw === '') return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** The bare name in a Host header or address: no port, lower case, no trailing dot. */
export function hostName(value: string): string {
  try {
    return new URL(`http://${value.trim()}`).hostname.replace(/\.$/, '');
  } catch {
    return '';
  }
}

/** Every name a request says it was made to. A proxy that rewrites Host often keeps the other. */
function requestNames(headers: IncomingHttpHeaders): string[] {
  const forwarded = [headers['x-forwarded-host'] ?? []].flat().flatMap(value => value.split(','));
  return [headers.host ?? '', ...forwarded].map(hostName).filter(Boolean);
}

export function isRequestAt(headers: IncomingHttpHeaders, publicUrl: string): boolean {
  return !!publicUrl && requestNames(headers).includes(hostName(new URL(publicUrl).host));
}

/** True when this request may see share pages and nothing else. */
export function isShareOnlyRequest(headers: IncomingHttpHeaders): boolean {
  const { publicUrl, shareOnly } = getShareSettings();
  return shareOnly && isRequestAt(headers, publicUrl);
}

/** A name only the home network or a VPN uses. Apps connect by these, so they are not limited by default. */
export function isLocalName(name: string): boolean {
  if (name.startsWith('[')) return /^\[(::1\]|f[cd]|fe80)/.test(name);
  const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(name);
  if (ip) {
    const [first, second] = [Number(ip[1]), Number(ip[2])];
    return first === 10 || first === 127 || (first === 192 && second === 168) || (first === 169 && second === 254)
      || (first === 172 && second >= 16 && second <= 31) || (first === 100 && second >= 64 && second <= 127);
  }
  return !name.includes('.') || /\.(local|lan|home\.arpa|internal)$/.test(name);
}

/**
 * Where a link points. Without a public address it is the address the caller
 * used to reach this server, which works on the home network. A caller on the
 * server itself used `localhost`, which means nothing to anyone else, so the
 * link names the server's network address instead.
 */
export function shareBaseUrl(protocol: string, host: string, lanHost: () => string | null = () => getAdvertisedHost()): string {
  const { publicUrl } = getShareSettings();
  if (publicUrl) return publicUrl;
  const lan = isLoopbackHost(hostName(host)) ? lanHost() : null;
  const port = /:(\d+)$/.exec(host)?.[1];
  return `${protocol}://${lan ? `${lan}${port ? `:${port}` : ''}` : host}`;
}
