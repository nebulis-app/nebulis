import i18n from '../../i18n';
import { libText } from '../libText';
import { FitsDamagedError } from '../fits';

export const BASE = '/api';

const TOKEN_KEY = 'nebulis_auth_token';
/** A flag, not the JWT: the web session itself is an httpOnly cookie the page cannot read. */
const SESSION_FLAG = 'cookie';

// Storage can throw (private windows, blocked site data, some WebViews). Reading then behaves as signed out
// instead of breaking every request before it is sent.
export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(_token: string): void {
  void _token;
  // The server sets the httpOnly session cookie in the same response. Only a flag is kept here, so a script on the page cannot read
  // the token out of storage; the cookie goes with same-origin requests by itself.
  try {
    localStorage.setItem(TOKEN_KEY, SESSION_FLAG);
  } catch { /* the cookie still carries the session */ }
}

export function clearAuthToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch { /* nothing to clear */ }
}

export function authHeaders(): HeadersInit {
  // Nothing to send: the web session is a cookie. Native clients and scripts keep using Authorization: Bearer and X-API-Key.
  return {};
}

interface ApiEnvelope<T> { ok: boolean; data: T; meta?: unknown }

function isEnvelope(v: unknown): v is ApiEnvelope<unknown> {
  return typeof v === 'object' && v !== null && 'ok' in v && 'data' in v;
}

/**
 * Resolves a server error to display text.
 *
 * The server's `{ error: { code, message } }` envelope (see
 * `server/middleware/apiEnvelope.ts`) always carries an English `message` —
 * the server has no notion of the client's language. `code` is a stable
 * identifier (e.g. `NOT_FOUND`, `NO_SITE`) that's meant to survive
 * wording changes, so it doubles as a translation key: `errors.json`'s
 * `serverCodes.<code>` group carries a real translation for codes that are
 * unambiguous (one code, one message, everywhere it's used). A code with no
 * entry there — most of them, for now — falls straight through to the
 * server's English `message`, which is exactly the safe placeholder
 * behavior: nothing shows a raw key or breaks while codes are translated
 * incrementally over time.
 *
 * `LIBRARY_BUSY` covers a dozen kinds of work, so it has no single translation: the server names the one that is running
 * in `work`, and the message is built from that (`libraryWorkText`).
 */
export function errorMessage(v: unknown, fallback: string): string {
  if (typeof v !== 'object' || v === null || !('error' in v)) return fallback;
  const { error } = v;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const { message } = error;
    if (typeof message !== 'string') return fallback;
    const work = libraryWorkOf(error);
    if (work && 'code' in error && error.code === 'LIBRARY_BUSY') {
      return i18n.t('libraryWorkRetry', { ns: 'errors', work: libraryWorkText(work) });
    }
    if ('code' in error && typeof error.code === 'string') {
      const key = `serverCodes.${error.code}`;
      if (i18n.exists(key, { ns: 'errors' })) {
        return i18n.t(key, { ns: 'errors' });
      }
    }
    return message;
  }
  return fallback;
}

/** The `work` field of an error body, when this app has words for it. */
function libraryWorkOf(error: object): string | null {
  if (!('work' in error) || typeof error.work !== 'string') return null;
  return i18n.exists(`libraryWork.${error.work}`, { ns: 'errors' }) ? error.work : null;
}

/** What is using the library, as a sentence: "An archive run is in progress." */
export function libraryWorkText(work: string): string {
  return i18n.t(`libraryWork.${work}`, { ns: 'errors' });
}

/** A request the server answered with an error. Carries the server's stable `code` so a caller can offer a way
 *  forward for a particular failure (a drive swap to confirm) instead of only showing the message. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  /** For `LIBRARY_BUSY`: what is using the library. */
  readonly work: string | null;
  constructor(message: string, status: number, code: string | null, work: string | null = null) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.work = work;
  }
}

function errorWorkOf(v: unknown): string | null {
  if (typeof v !== 'object' || v === null || !('error' in v)) return null;
  return typeof v.error === 'object' && v.error !== null ? libraryWorkOf(v.error) : null;
}

function errorCodeOf(v: unknown): string | null {
  if (typeof v !== 'object' || v === null || !('error' in v)) return null;
  const { error } = v;
  if (typeof error !== 'object' || error === null || !('code' in error)) return null;
  return typeof error.code === 'string' ? error.code : null;
}

export async function fetchJSON<T>(url: string, options?: RequestInit): Promise<T> {
  return (await fetchJSONWithMeta<T>(url, options)).data;
}

/**
 * Same as fetchJSON, but also returns the envelope's `meta` (undefined when the
 * response has none). For the few endpoints that put request-level details
 * there, e.g. POST /planner/plan's weather summary.
 */
export async function fetchJSONWithMeta<T>(url: string, options?: RequestInit): Promise<{ data: T; meta: unknown }> {
  // Merge, don't replace: a caller passing its own `headers` (e.g. Content-Type)
  // must not silently drop the auth header, which 401s and logs the user out.
  const headers = new Headers({ 'Content-Type': 'application/json', ...authHeaders() });
  new Headers(options?.headers).forEach((value, key) => headers.set(key, value));
  const res = await fetch(`${BASE}${url}`, { ...options, headers });
  if (!res.ok) {
    if (res.status === 401) {
      clearAuthToken();
      window.dispatchEvent(new CustomEvent('nebulis:auth-cleared'));
    }
    // A write the UI offered came back forbidden: our cached role is stale or
    // was never confirmed. Let AuthContext re-check so the offending controls
    // disappear instead of failing again on the next click.
    if (res.status === 403) {
      window.dispatchEvent(new CustomEvent('nebulis:forbidden'));
    }
    // HTTP/2 has no reason phrase, so statusText is empty there: fall back to the code rather than show a blank error.
    const statusLabel = res.statusText || `HTTP ${res.status}`;
    const body: unknown = await res.json().catch(() => ({ error: statusLabel }));
    throw new ApiRequestError(errorMessage(body, statusLabel), res.status, errorCodeOf(body), errorWorkOf(body));
  }
  // A proxy, captive portal or error page can answer 200 with HTML. That is a failed request, not a SyntaxError.
  const body: unknown = await res.json().catch(() => {
    throw new ApiRequestError(libText('request.unexpected', { status: res.status }), res.status, null);
  });
  // Unwrap API envelope if present: { ok, data, meta }.
  //
  // Trust boundary — T is a caller-supplied description of a server response;
  // nothing at runtime knows what T is, so no guard can be written here. The
  // envelope itself IS proven (isEnvelope above); only the payload inside is
  // taken on trust: the server validates request bodies with Zod but does not
  // validate its responses, so a shape change is not caught at runtime. Callers
  // that handle genuinely untrusted or optional data should narrow again at the
  // call site.
  const payload: unknown = isEnvelope(body) ? body.data : body;
  const meta: unknown = isEnvelope(body) ? body.meta : undefined;
  return { data: payload as T, meta };
}

type TFunc = (key: string, opts?: Record<string, unknown>) => string;

export async function fetchBinary(url: string, signal?: AbortSignal, t?: TFunc): Promise<ArrayBuffer> {
  const res = await fetch(url, { headers: authHeaders(), signal });
  // The server's answer for a FITS file it cannot draw.
  if (res.status === 422) throw new FitsDamagedError(t);
  if (!res.ok) {
    throw new Error(
      t
        ? t('errors:requestFailed', { status: res.status, statusText: res.statusText })
        : libText('request.failed', { status: `${res.status} ${res.statusText}` })
    );
  }
  return res.arrayBuffer();
}
