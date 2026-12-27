import { fetchJSON } from './client';

// Onboarding / auth status
interface AuthStatus {
  hasUsers: boolean;
  userCount: number;
  requiresSetup: boolean;
  /** Absent on servers older than single sign-on. */
  oidc?: { enabled: boolean; label: string };
}
export const getAuthStatus = () => fetchJSON<AuthStatus>('/auth/status');
export const registerUser = (data: { username: string; password: string; displayName: string; email: string }) =>
  fetchJSON<{ token: string }>('/auth/register', { method: 'POST', body: JSON.stringify(data) });
export const loginUser = (data: { username: string; password: string }) =>
  fetchJSON<{ token: string }>('/auth/login', { method: 'POST', body: JSON.stringify(data) });
export const logoutUser = () => fetchJSON<{ ok: true }>('/auth/logout', { method: 'POST', body: JSON.stringify({}) });

// User management
export type UserRole = 'admin' | 'viewer';
/** Coerce a DOM select string to UserRole. Unknown values fall back to 'viewer'. */
export function toUserRole(v: string): UserRole {
  return v === 'admin' ? 'admin' : 'viewer';
}

interface AppUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  createdAt: string;
  role: UserRole;
}

interface CurrentUser {
  id: string;
  username: string;
  displayName: string;
  email: string;
  createdAt: string;
  role: UserRole;
}

export const getCurrentUser = () => fetchJSON<CurrentUser>('/auth/me');
export const getUsers = () => fetchJSON<AppUser[]>('/auth/users');
export const createUser = (data: { username: string; email: string; password: string; displayName: string; role?: UserRole }) =>
  fetchJSON<AppUser[]>('/auth/users', { method: 'POST', body: JSON.stringify(data) });
export const deleteAppUser = (id: string) =>
  fetchJSON<AppUser[]>(`/auth/users/${id}`, { method: 'DELETE' });
export const resetUserPassword = (id: string, password: string) =>
  fetchJSON<{ updated: boolean }>(`/auth/users/${id}/password`, { method: 'PUT', body: JSON.stringify({ password }) });
export const updateUserRole = (id: string, role: UserRole) =>
  fetchJSON<AppUser[]>(`/auth/users/${id}/role`, { method: 'PUT', body: JSON.stringify({ role }) });
export const updateUserProfile = (id: string, data: { displayName: string; email: string }) =>
  fetchJSON<AppUser[]>(`/auth/users/${id}/profile`, { method: 'PUT', body: JSON.stringify(data) });

// Watermark presets (per-user, stored server-side). Mirrors
// server/lib/userPreferences.ts's WatermarkPresetSchema, kept in sync manually.
export interface WatermarkPreset {
  id: string;
  name: string;
  text: string;
  /** Preview-canvas pixels. Written for compatibility; `sizePct` wins when present. */
  fontSize: number;
  fontFamily: string;
  color: string;
  bold: boolean;
  italic: boolean;
  opacity: number;
  align: 'left' | 'center' | 'right';
  angle: number;
  /** Font size as a fraction of the rendered picture height. Absent on presets saved before this field. */
  sizePct?: number;
  /** 0–1 anchor on the rendered canvas. Absent on presets saved before this field. */
  x?: number;
  y?: number;
}

export const getWatermarkPresets = () =>
  fetchJSON<WatermarkPreset[]>('/preferences/watermarks');

export const saveWatermarkPresets = (presets: WatermarkPreset[]) =>
  fetchJSON<WatermarkPreset[]>('/preferences/watermarks', {
    method: 'PUT',
    body: JSON.stringify(presets),
  });

/** Last app version this user acknowledged in the What's New popup. Null
 *  when they've never seen it; a new account starts with the running version. */
export const getLastSeenVersion = () =>
  fetchJSON<{ lastSeenVersion: string | null }>('/preferences/last-seen-version');

/** When this user dismissed the "Enjoying Nebulis?" ask (ISO instant, null if they have not), and whether the server
 *  says it is time to show it: after two weeks and ten nights. An older server sends no `due`. */
export const getSupportAskSeen = () =>
  fetchJSON<{ seenAt: string | null; due?: boolean }>('/preferences/support-ask');

/** Record that the support ask was seen. The first call keeps its date. */
export const setSupportAskSeen = () =>
  fetchJSON<{ seenAt: string }>('/preferences/support-ask', { method: 'PUT' });

/** When this user dismissed the "About Control" popup (ISO instant), or null if they have not. */
export const getControlIntroSeen = () =>
  fetchJSON<{ seenAt: string | null }>('/preferences/control-intro');

/** Record that the Control intro was seen. The first call keeps its date. */
export const setControlIntroSeen = () =>
  fetchJSON<{ seenAt: string }>('/preferences/control-intro', { method: 'PUT' });

/** Mark `version` as acknowledged for this user. Called when they click
 *  "Got it" on the What's New popup. */
export const setLastSeenVersion = (version: string) =>
  fetchJSON<{ lastSeenVersion: string }>('/preferences/last-seen-version', {
    method: 'PUT',
    body: JSON.stringify({ version }),
  });
