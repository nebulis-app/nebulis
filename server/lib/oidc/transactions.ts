/**
 * Pending single sign-on attempts, held in memory between /start and /callback (the server is one process, like the auth
 * rate limiter). Each is keyed by the `state` sent to the provider and bound to the browser that started it by a random id in
 * a short-lived cookie, so a callback replayed in someone else's browser (login CSRF) or a second time is refused.
 */
import { randomBytes } from 'crypto';
import { randomNonce, randomPKCECodeVerifier, randomState } from 'openid-client';

export type OidcMode = 'login' | 'link' | 'native';

export interface OidcTx {
  state: string;
  bindingId: string;
  nonce: string;
  codeVerifier: string;
  mode: OidcMode;
  returnTo: string;
  userId?: string;
  /** Native mode: the app's S256 PKCE challenge, stored on the pairing row once the sign-in succeeds. */
  nativeChallenge?: string;
  deviceName?: string;
  /** Who started it, so one address cannot fill the table and push everyone else out. */
  ip?: string;
  createdAt: number;
}

export const TX_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING = 1000;
const MAX_PENDING_PER_CLIENT = 20;

const pending = new Map<string, OidcTx>();

function sweep<T extends { createdAt: number }>(map: Map<string, T>, now: number): void {
  for (const [key, value] of map) {
    if (now - value.createdAt > TX_TTL_MS) map.delete(key);
  }
}

function capped<T>(map: Map<string, T>): void {
  while (map.size >= MAX_PENDING) {
    const oldest = map.keys().next();
    if (oldest.done) return;
    map.delete(oldest.value);
  }
}

/** Drops this address's oldest attempts so it holds at most {@link MAX_PENDING_PER_CLIENT}, the new one included. */
function cappedPerClient(ip: string): void {
  const mine = [...pending.values()].filter((tx) => tx.ip === ip);
  for (const tx of mine.slice(0, Math.max(0, mine.length - MAX_PENDING_PER_CLIENT + 1))) pending.delete(tx.state);
}

export function createTx(input: Pick<OidcTx, 'mode' | 'returnTo' | 'userId' | 'nativeChallenge' | 'deviceName' | 'ip'>): OidcTx {
  const now = Date.now();
  sweep(pending, now);
  if (input.ip) cappedPerClient(input.ip);
  capped(pending);
  const tx: OidcTx = {
    ...input,
    state: randomState(),
    bindingId: randomBytes(24).toString('base64url'),
    nonce: randomNonce(),
    codeVerifier: randomPKCECodeVerifier(),
    createdAt: now,
  };
  pending.set(tx.state, tx);
  return tx;
}

/** Single use: the entry is removed on any lookup, matching or not. */
export function consumeTx(state: string, bindingId: string | null): OidcTx | null {
  const tx = pending.get(state);
  if (!tx) return null;
  pending.delete(state);
  if (Date.now() - tx.createdAt > TX_TTL_MS) return null;
  if (!bindingId || bindingId !== tx.bindingId) return null;
  return tx;
}

interface NativeConfirmation {
  confirmId: string;
  bindingId: string;
  userId: string;
  challenge: string;
  deviceName: string;
  createdAt: number;
}

const nativeConfirmations = new Map<string, NativeConfirmation>();

/** An app sign-in the provider approved, waiting for the person to confirm it in the same browser. */
export function createNativeConfirmation(input: Pick<NativeConfirmation, 'userId' | 'challenge' | 'deviceName'>): NativeConfirmation {
  const now = Date.now();
  sweep(nativeConfirmations, now);
  capped(nativeConfirmations);
  const entry: NativeConfirmation = {
    ...input,
    confirmId: randomBytes(24).toString('base64url'),
    bindingId: randomBytes(24).toString('base64url'),
    createdAt: now,
  };
  nativeConfirmations.set(entry.confirmId, entry);
  return entry;
}

/** Single use, bound to the browser by its cookie, like {@link consumeTx}. */
export function consumeNativeConfirmation(confirmId: string, bindingId: string | null): NativeConfirmation | null {
  const entry = nativeConfirmations.get(confirmId);
  if (!entry) return null;
  nativeConfirmations.delete(confirmId);
  if (Date.now() - entry.createdAt > TX_TTL_MS) return null;
  if (!bindingId || bindingId !== entry.bindingId) return null;
  return entry;
}

/** A same-site path to land on after sign-in, or `/`. Never a protocol-relative or absolute URL. */
export function sanitizeReturnTo(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return '/';
  // Browsers drop tabs and newlines and treat \\ as / while parsing a URL, so "/\t/evil.com" would become "//evil.com".
  // Refuse any control character, space or backslash, then let the URL parser confirm it stays on this origin.
  if ([...raw].some((ch) => ch.charCodeAt(0) <= 0x20 || ch.charCodeAt(0) === 0x7f || ch === '\\')) return '/';
  try {
    const url = new URL(raw, 'http://placeholder.invalid');
    if (url.origin !== 'http://placeholder.invalid') return '/';
    // Dot segments are resolved by the parser, so "/.//evil.com" comes out as "//evil.com": check the result too.
    const out = `${url.pathname}${url.search}${url.hash}`;
    if (out.startsWith('//')) return '/';
    // Landing on an API route would turn a cross-site link into a same-site request that carries the session cookie.
    // Express matches routes case-insensitively, so compare in lower case.
    const path = url.pathname.toLowerCase();
    if (path === '/api' || path.startsWith('/api/')) return '/';
    return out;
  } catch {
    return '/';
  }
}
