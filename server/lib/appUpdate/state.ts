/**
 * In-memory + on-disk state for the desktop auto-updater.
 *
 * In-memory: the latest manifest check result, surfaced by GET /meta/update so
 * the web UI can show its banner.
 *
 * On-disk: the staged installer and an apply marker live under
 * {DATA_DIR}/updates/. The native helper that performs the privileged install
 * (Windows tray / macOS menubar app) reads these directly — it has no auth
 * token, so a file handoff is simpler and more robust than an HTTP call:
 *
 *   {DATA_DIR}/updates/<installer basename>   the verified, staged installer
 *   {DATA_DIR}/updates/apply.json             written when the user clicks
 *                                             Install; the helper consumes and
 *                                             deletes it after applying.
 */

import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../paths.js';
import { parseJsonRecord } from '../typeGuards.js';
import type { UpdatePlatform } from './platform.js';
import type { UpdateChannel } from './manifest.js';

export const UPDATES_DIR = path.join(DATA_DIR, 'updates');
export const APPLY_MARKER_PATH = path.join(UPDATES_DIR, 'apply.json');

/** The tray polls every 3 s and the menu bar app every 5 s (once a minute for a repeat), so a
 *  marker still there after this long means no helper is running to act on it. */
export const APPLY_UNANSWERED_MS = 75_000;

export interface UpdateStatus {
  platform: UpdatePlatform | null;
  channel: UpdateChannel;
  currentVersion: string;
  latestVersion: string | null;
  latestBuild: number | null;
  updateAvailable: boolean;
  mandatory: boolean;
  notesUrl: string | null;
  /** A verified installer is on disk and ready to apply instantly (Windows). */
  staged: boolean;
  stagedPath: string | null;
  stagedSha256: string | null;
  lastCheckedAt: number | null;
  lastError: string | null;
}

let status: UpdateStatus = {
  platform: null,
  channel: 'stable',
  currentVersion: '0.0.0',
  latestVersion: null,
  latestBuild: null,
  updateAvailable: false,
  mandatory: false,
  notesUrl: null,
  staged: false,
  stagedPath: null,
  stagedSha256: null,
  lastCheckedAt: null,
  lastError: null,
};

/** True while an unconsumed apply marker exists on disk. */
export function isApplyRequested(): boolean {
  return fs.existsSync(APPLY_MARKER_PATH);
}

function isApplyUnanswered(): boolean {
  try {
    return Date.now() - fs.statSync(APPLY_MARKER_PATH).mtimeMs > APPLY_UNANSWERED_MS;
  } catch {
    return false;
  }
}

export function getUpdateStatus(): UpdateStatus & { applyRequested: boolean; applyUnanswered: boolean } {
  // Both are derived from the marker file rather than memory so they clear the
  // instant the native helper consumes (deletes) the marker, and so they read
  // correctly after a restart.
  return { ...status, applyRequested: isApplyRequested(), applyUnanswered: isApplyUnanswered() };
}

/** Patch that marks nothing as staged. */
export const NOTHING_STAGED = { staged: false, stagedPath: null, stagedSha256: null } as const;

type UpdateAvailableListener = (status: UpdateStatus) => void;
const updateAvailableListeners: UpdateAvailableListener[] = [];

/** Called each time a status update says a newer version is available (the
 *  listener decides whether it has already announced that version). Kept as a
 *  listener so this module stays free of the alerts code and its database. */
export function onUpdateAvailable(listener: UpdateAvailableListener): void {
  updateAvailableListeners.push(listener);
}

export function setUpdateStatus(patch: Partial<UpdateStatus>): void {
  status = { ...status, ...patch };
  if (status.updateAvailable && status.latestVersion) {
    for (const listener of updateAvailableListeners) {
      try {
        listener(status);
      } catch (err) {
        console.warn('[appUpdate] update listener failed:', err instanceof Error ? err.message : err);
      }
    }
  }
}

/**
 * Write the apply marker the native helper polls for. Returns false when there
 * is no update to apply.
 *
 * On Windows the marker carries the verified staged installer path + hash, and
 * the tray refuses to run without them. On macOS there is no staged file (the
 * server delegates download to Sparkle), so the marker is just the signal for
 * the menubar app to invoke Sparkle's check-and-install.
 */
export function requestApply(): boolean {
  if (!status.updateAvailable) return false;
  if (status.platform === 'win-x64') {
    // Windows must have a verified staged installer first, and it must still be there.
    if (!status.staged || !status.stagedPath || !status.stagedSha256) return false;
    if (!fs.existsSync(status.stagedPath)) {
      setUpdateStatus(NOTHING_STAGED);
      return false;
    }
  }
  fs.mkdirSync(UPDATES_DIR, { recursive: true });
  const marker = {
    version: status.latestVersion,
    build: status.latestBuild,
    platform: status.platform,
    installerPath: status.stagedPath,
    sha256: status.stagedSha256,
    requestedAt: Date.now(),
  };
  fs.writeFileSync(APPLY_MARKER_PATH, JSON.stringify(marker, null, 2), 'utf8');
  return true;
}

export function clearApplyMarker(): void {
  try { fs.unlinkSync(APPLY_MARKER_PATH); } catch { /* already gone */ }
}

/** The version and build an unconsumed marker asks for, or null when there is none to read. */
export function readApplyTarget(): { version: string; build: number } | null {
  try {
    const marker = parseJsonRecord(fs.readFileSync(APPLY_MARKER_PATH, 'utf8'));
    if (!marker || typeof marker.version !== 'string') return null;
    return { version: marker.version, build: typeof marker.build === 'number' ? marker.build : 0 };
  } catch {
    return null;
  }
}
