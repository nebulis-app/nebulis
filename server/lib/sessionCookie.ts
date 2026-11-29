/**
 * The web session cookie. The JWT is still returned by `/auth/login` for native clients, but the web app keeps it only in an
 * httpOnly cookie: a script on the page cannot read it, so an XSS cannot take the token away to use later. `SameSite=Strict`
 * keeps another site from driving the session with the cookie. Set `NEBULIS_COOKIE_SECURE=1` when the app is served over HTTPS.
 */
import type { Request, Response } from 'express';

export const SESSION_COOKIE = 'nebulis_session';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export const secure = (): boolean => process.env.NEBULIS_COOKIE_SECURE === '1';

export function sessionToken(req: Request): string | null {
  return readCookie(req, SESSION_COOKIE);
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at < 0) continue;
    if (part.slice(0, at).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(at + 1).trim()) || null;
    } catch {
      return null;
    }
  }
  return null;
}

/** `https` is for a caller that knows the browser is on https (single sign-on, from its configured public URL). */
export function setSessionCookie(res: Response, token: string, https = false): void {
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: https || secure(), path: '/', maxAge: MAX_AGE_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', secure: secure(), path: '/' });
}
