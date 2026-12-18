/**
 * Background catalog pack update checker.
 *
 * Runs once 60 seconds after server startup (to avoid load), then every 24h.
 * Compares the remote index.json against installed pack versions. If any tier
 * has a newer version, installs it silently in the background.
 *
 * Does not run if the prefetch job is already running.
 */

import { fetchJson, fetchText } from './download.js';
import { verifyManifestSignature } from './verify.js';
import { PackIndex, type CatalogTier } from './manifest.js';
import { getAllPackStates } from './state.js';
import { installCatalogPacks } from './install.js';
import { getPrefetchStatus, startPrefetch } from '../catalogPrefetch.js';
import { findTiersWithStaleMasters, repairOldScraperPictures } from './heal.js';
import { DATA_DIR } from '../paths.js';
import path from 'node:path';

const PACK_INDEX_URL = 'https://downloads.nebulis.app/catalog/v1/index.json';
const PACK_INDEX_SIG_URL = 'https://downloads.nebulis.app/catalog/v1/index.json.sig';
const STARTUP_DELAY_MS = 60_000;
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

type PrewarmFn = (id: string, masterPath: string, source: 'hubble' | 'dss2') => Promise<void>;

let checkTimer: ReturnType<typeof setTimeout> | null = null;

export function startPackUpdateChecker(prewarm: PrewarmFn): void {
  checkTimer = setTimeout(() => void runUpdateCheck(prewarm), STARTUP_DELAY_MS);
}

export function stopPackUpdateChecker(): void {
  if (checkTimer) {
    clearTimeout(checkTimer);
    checkTimer = null;
  }
}

async function runUpdateCheck(prewarm: PrewarmFn): Promise<void> {
  checkTimer = setTimeout(() => void runUpdateCheck(prewarm), CHECK_INTERVAL_MS);
  await checkAndUpdatePacks(prewarm);
}

// Guards against concurrent invocations of this function itself — distinct
// from getPrefetchStatus().running below, which only guards against the
// *prefetch* job. Without this, the 24h timer here and the nightly batch's
// own direct call (plannerNightlyPrefetch.ts) can overlap (e.g. a server
// restart that realigns the 24h timer with the nightly 03:00 slot) and both
// reach installCatalogPacks concurrently, interleaving writes to the same
// pack file.
let inFlight: Promise<void> | null = null;

export async function checkAndUpdatePacks(prewarm: PrewarmFn): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = runCheckAndUpdatePacks(prewarm).finally(() => { inFlight = null; });
  return inFlight;
}

async function runCheckAndUpdatePacks(prewarm: PrewarmFn): Promise<void> {
  // First: it needs no network and no installed pack.
  repairOldScraperPictures(path.join(DATA_DIR, 'sky-cache'));
  const installedStates = getAllPackStates();
  if (installedStates.length === 0) {
    if (!getPrefetchStatus().running) {
      console.log('[packUpdater] no packs installed — triggering initial download');
      startPrefetch({ packsOnly: true });
    }
    return;
  }

  const controller = new AbortController();
  try {
    const [indexBuf, indexSig] = await Promise.all([
      fetchJson(PACK_INDEX_URL, controller.signal),
      fetchText(PACK_INDEX_SIG_URL, controller.signal),
    ]);

    if (!verifyManifestSignature(indexBuf, indexSig)) {
      console.warn('[packUpdater] index.json signature invalid');
      return;
    }

    const index = PackIndex.parse(JSON.parse(indexBuf.toString('utf8')));

    const tiersToUpdate: CatalogTier[] = [];
    const installedTierSet = new Set(installedStates.map(s => s.tier));

    for (const state of installedStates) {
      const remote = index.tiers.find(t => t.tier === state.tier);
      if (remote && remote.version !== state.version) {
        console.log(`[packUpdater] ${state.tier}: update available v${state.version} → v${remote.version}`);
        tiersToUpdate.push(state.tier);
      }
    }

    // Also detect tiers present in the remote index that have never been installed.
    // Without this, users who already have Messier installed would never receive
    // Caldwell or any other tier added after their first install.
    for (const remoteTier of index.tiers) {
      if (!installedTierSet.has(remoteTier.tier)) {
        console.log(`[packUpdater] ${remoteTier.tier}: new tier available, scheduling install`);
        tiersToUpdate.push(remoteTier.tier);
      }
    }

    // Tiers already at the current version can still hold Hubble masters that
    // are not the pack's (written by an old scraper, kept by the installer's
    // no-overwrite guard). Checked against the signed manifest hashes, which
    // costs no archive download; only a tier that fails the check reinstalls.
    const upToDate = installedStates
      .map(s => s.tier)
      .filter(tier => !tiersToUpdate.includes(tier));
    const repairTiers = await findTiersWithStaleMasters(
      index, upToDate, path.join(DATA_DIR, 'sky-cache'), controller.signal,
    );
    const toInstall = [...tiersToUpdate, ...repairTiers];

    if (toInstall.length === 0) return;

    if (getPrefetchStatus().running) {
      console.log('[packUpdater] prefetch job running — deferring update');
      return;
    }

    console.log(`[packUpdater] installing updates for: ${toInstall.join(', ')}`);
    await installCatalogPacks(toInstall, controller.signal, prewarm, { forceTiers: repairTiers });
    console.log('[packUpdater] update complete');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg !== 'aborted') console.warn('[packUpdater] update check failed:', msg);
  }
}
