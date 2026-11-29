/**
 * Background desktop app update checker.
 *
 * Mirrors catalogPack/updater.ts: runs ~90s after startup, then every 6h.
 * Fetches the signed manifest for the configured channel, verifies the
 * Ed25519 signature, and compares the latest version to the running build.
 *
 * When a newer version exists:
 *   - Windows: pre-stage (download + SHA-256 verify) the installer into
 *     {DATA_DIR}/updates/ so the tray can apply it instantly.
 *   - macOS: just report availability — Sparkle in NebulisMac handles the
 *     download/verify/install itself.
 *
 * It never installs anything on its own. The user clicks Install in the web UI
 * (or the native menu), which calls POST /meta/update/apply.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fetchJson, fetchText, downloadToFile } from '../catalogPack/download.js';
import { verifyFileSha256 } from '../catalogPack/verify.js';
import { verifyAppManifestSignature } from './verify.js';
import { AppUpdateIndex, type UpdateChannel } from './manifest.js';
import { getUpdatePlatform, getCurrentVersion, compareVersions, isDesktopBuild } from './platform.js';
import { getSettingsData } from '../telescopes.js';
import { UPDATES_DIR, NOTHING_STAGED, setUpdateStatus, getUpdateStatus, clearApplyMarker, readApplyTarget } from './state.js';
import { logEvent } from '../systemLog.js';

const BASE_URL = 'https://downloads.nebulis.app/app/v1';
const STARTUP_DELAY_MS = 90_000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

let checkTimer: ReturnType<typeof setTimeout> | null = null;

function readChannel(): UpdateChannel {
  try {
    const settings = getSettingsData();
    return settings.updateChannel === 'beta' ? 'beta' : 'stable';
  } catch {
    return 'stable';
  }
}

/** Whether the user has opted into automatic checking + pre-downloading. */
export function isAutoUpdateEnabled(): boolean {
  try {
    return getSettingsData().autoUpdateEnabled === true;
  } catch {
    return false;
  }
}

/** Auto-poll only for opted-in, packaged desktop builds. */
function shouldAutoPoll(): boolean {
  return isAutoUpdateEnabled() && isDesktopBuild();
}

export function startAppUpdateChecker(): void {
  const platform = getUpdatePlatform();
  const { version } = getCurrentVersion();
  // Seed status so GET /meta/update reports the right platform even before the
  // first poll (and so non-desktop builds report platform=null to the web UI).
  setUpdateStatus({ platform, currentVersion: version, channel: readChannel() });
  clearFinishedApplyRequest();
  // Auto-poll only when the user has opted in AND this is a packaged desktop
  // build. Off by default. A manual POST /meta/update/check still works in any
  // environment regardless of this setting.
  if (!shouldAutoPoll()) return;
  checkTimer = setTimeout(() => void runUpdateCheck(), STARTUP_DELAY_MS);
}

/**
 * Drop a request left from before this process started once the running build has
 * caught up with it (the user ran the installer by hand). Left in place, a tray
 * that starts later would install an older build over the newer one.
 */
function clearFinishedApplyRequest(): void {
  const target = readApplyTarget();
  const { version, build, known } = getCurrentVersion();
  if (!target || !known) return;
  const cmp = compareVersions(target.version, version);
  if (cmp < 0 || (cmp === 0 && target.build <= build)) clearApplyMarker();
}

/** Forget the staged installer, and any request to run it. */
function discardStaged(): void {
  setUpdateStatus(NOTHING_STAGED);
  clearApplyMarker();
}

export function stopAppUpdateChecker(): void {
  if (checkTimer) {
    clearTimeout(checkTimer);
    checkTimer = null;
  }
}

// Guards against concurrent invocations of this function itself. It has
// several independent triggers (the 24h timer, a manual POST
// /meta/update/check, and a settings change) that can overlap, and unlike
// checkAndUpdatePacks's tier-versioned tmp dirs, stageWindowsInstaller below
// downloads to a fixed, non-unique `dest` path — two concurrent downloads
// would interleave writes to the same file.
let inFlight: Promise<void> | null = null;

/** Run a check now (also used by POST /meta/update/check). Safe to call anytime. */
export async function runUpdateCheck(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = runUpdateCheckInner().finally(() => { inFlight = null; });
  return inFlight;
}

async function runUpdateCheckInner(): Promise<void> {
  // Keep the periodic loop alive only while auto-update is enabled. A manual
  // check still runs the detection below even when auto-update is off; it just
  // doesn't schedule a follow-up.
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = shouldAutoPoll() ? setTimeout(() => void runUpdateCheck(), CHECK_INTERVAL_MS) : null;

  const platform = getUpdatePlatform();
  const { version: currentVersion, build: currentBuild, known: versionKnown } = getCurrentVersion();
  const channel = readChannel();
  // Snapshot before this check overwrites it, so we can tell whether the
  // outcome below is new information (worth a log entry) or just a repeat of
  // what the last poll already found.
  const previousStatus = getUpdateStatus();
  setUpdateStatus({ platform, currentVersion, channel });
  if (!platform) return;

  const controller = new AbortController();
  try {
    const indexUrl = `${BASE_URL}/${channel}/index.json`;
    const sigUrl = `${indexUrl}.sig`;
    const [indexBuf, indexSig] = await Promise.all([
      fetchJson(indexUrl, controller.signal),
      fetchText(sigUrl, controller.signal),
    ]);

    if (!verifyAppManifestSignature(indexBuf, indexSig)) {
      setUpdateStatus({ lastCheckedAt: Date.now(), lastError: 'manifest signature invalid' });
      console.warn('[appUpdate] manifest signature invalid — ignoring');
      logEvent({
        category: 'system',
        event: 'update_check_failed',
        level: 'warning',
        message: `Update manifest signature for the ${channel} channel failed verification and was ignored.`,
        metadata: { channel },
      });
      return;
    }

    const index = AppUpdateIndex.parse(JSON.parse(indexBuf.toString('utf8')));
    const latest = index.latest;
    setUpdateStatus({ latestBuild: latest.build });

    // Kill switch: a yanked release is pulled back for everyone who has not
    // updated yet. Report the version so the UI can say "on the latest" but
    // never offer it.
    if (latest.yanked) {
      discardStaged();
      setUpdateStatus({
        latestVersion: latest.version,
        updateAvailable: false,
        mandatory: false,
        notesUrl: latest.notesUrl,
        lastCheckedAt: Date.now(),
        lastError: null,
      });
      console.warn(`[appUpdate] latest ${channel} release ${latest.version} is yanked — not offering`);
      return;
    }

    // Downgrade protection: only ever offer a strictly newer version or build.
    const versionCmp = compareVersions(latest.version, currentVersion);
    if (versionCmp < 0 || (versionCmp === 0 && latest.build <= currentBuild)) {
      discardStaged();
      setUpdateStatus({
        latestVersion: latest.version,
        updateAvailable: false,
        mandatory: false,
        notesUrl: latest.notesUrl,
        lastCheckedAt: Date.now(),
        lastError: null,
      });
      return;
    }

    // Enforce minUpgradableFrom: in-place upgrade is only safe from recent builds.
    // Older installs must download the installer manually. Skipped when the
    // running version is unknown (package.json unreadable → currentVersion is
    // the "0.0.0" default): that is a deployment glitch, not a genuinely
    // ancient build, and blocking every update on it is the wrong call.
    if (versionKnown && compareVersions(currentVersion, latest.minUpgradableFrom) < 0) {
      discardStaged();
      setUpdateStatus({
        latestVersion: latest.version,
        updateAvailable: false,
        notesUrl: latest.notesUrl,
        lastCheckedAt: Date.now(),
        lastError: `current version ${currentVersion} is too old for an automatic update — please download the installer from nebulis.app`,
      });
      console.warn(`[appUpdate] ${currentVersion} < minUpgradableFrom ${latest.minUpgradableFrom} — blocking in-place update`);
      return;
    }

    const artifact = latest.artifacts[platform];
    if (!artifact) {
      // Newer version exists but no build for this platform/arch yet.
      discardStaged();
      setUpdateStatus({
        latestVersion: latest.version,
        updateAvailable: false,
        notesUrl: latest.notesUrl,
        lastCheckedAt: Date.now(),
        lastError: `no ${platform} artifact in manifest`,
      });
      return;
    }

    // An installer staged for an earlier release must stop being installable before the
    // new one is announced: its file is about to be replaced.
    const staged = getUpdateStatus();
    if (staged.stagedSha256 && staged.stagedSha256 !== artifact.sha256) discardStaged();

    setUpdateStatus({
      latestVersion: latest.version,
      updateAvailable: true,
      mandatory: latest.mandatory,
      notesUrl: latest.notesUrl,
      lastCheckedAt: Date.now(),
      lastError: null,
    });
    console.log(`[appUpdate] ${platform}: update available ${currentVersion} → ${latest.version} (${channel})`);

    // Only log when this is new information — otherwise every 6h poll while an
    // update sits unapplied would re-log the same "available" event.
    const alreadyKnown = previousStatus.updateAvailable && previousStatus.latestVersion === latest.version;
    if (!alreadyKnown) {
      logEvent({
        category: 'system',
        event: 'update_available',
        level: 'info',
        message: `Update available: ${currentVersion} → ${latest.version} (${channel} channel).`,
        metadata: { fromVersion: currentVersion, toVersion: latest.version, channel, mandatory: latest.mandatory },
      });
    }

    // macOS delegates download/install to Sparkle — do not pre-stage.
    if (platform !== 'win-x64') return;

    await stageWindowsInstaller(latest.version, artifact.url, artifact.sha256, controller.signal);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg !== 'aborted') {
      setUpdateStatus({ lastCheckedAt: Date.now(), lastError: msg });
      console.warn('[appUpdate] update check failed:', msg);
    }
  }
}

/**
 * Download the Windows installer into {DATA_DIR}/updates/ and verify its
 * SHA-256 before marking it staged. If a previously staged installer already
 * matches, skip the download. Removes stale installers from older versions.
 */
async function stageWindowsInstaller(version: string, url: string, sha256: string, signal: AbortSignal): Promise<void> {
  fs.mkdirSync(UPDATES_DIR, { recursive: true });
  const dest = path.join(UPDATES_DIR, path.basename(new URL(url).pathname));

  // Already staged and intact? Don't re-download. Check the file on disk
  // directly so a service restart doesn't lose the staged state. No log entry
  // here — this is a repeat finding, not new information.
  if (fs.existsSync(dest) && verifyFileSha256(dest, sha256)) {
    setUpdateStatus({ staged: true, stagedPath: dest, stagedSha256: sha256 });
    return;
  }

  // Drop any other installers in the staging dir (old versions, partials).
  for (const f of fs.readdirSync(UPDATES_DIR)) {
    if (f === path.basename(dest) || f === 'apply.json') continue;
    try { fs.unlinkSync(path.join(UPDATES_DIR, f)); } catch { /* ignore */ }
  }

  console.log(`[appUpdate] staging installer → ${dest}`);
  await downloadToFile(url, dest, signal);

  if (!verifyFileSha256(dest, sha256)) {
    try { fs.unlinkSync(dest); } catch { /* ignore */ }
    setUpdateStatus({ staged: false, stagedPath: null, stagedSha256: null, lastError: 'staged installer failed SHA-256 check' });
    console.warn('[appUpdate] staged installer failed SHA-256 verification — deleted');
    logEvent({
      category: 'system',
      event: 'update_verify_failed',
      level: 'error',
      message: `Downloaded installer for version ${version} failed SHA-256 verification and was deleted.`,
      metadata: { version },
    });
    return;
  }

  setUpdateStatus({ staged: true, stagedPath: dest, stagedSha256: sha256 });
  console.log('[appUpdate] installer staged and verified');
  logEvent({
    category: 'system',
    event: 'update_staged',
    level: 'info',
    message: `Downloaded and verified update ${version}. Ready to install.`,
    metadata: { version },
  });
}
