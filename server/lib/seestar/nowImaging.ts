/**
 * What a Seestar is imaging right now, for the control page.
 *
 * Two sources, and the first is the one to trust:
 *  - the share. The telescope names its work folder after the target (`NGC 925_sub`) and every frame after it
 *    (`Light_NGC 925_30.0s_IRCUT_20261028-202128.fit`), so the folder written to last, with a frame that landed within the last
 *    couple of exposures, says what it is imaging, how long, through which filter, and how many frames tonight.
 *  - the mount's position. When nothing is being written (the telescope was only slewed), the catalog object nearest the middle
 *    of the field is "what it is pointing at". It is a guess, and says so.
 *
 * Either way, when the catalog knows the object, the offset between the mount's position and the object is reported: that is the
 * same error Center on target works out, found without taking a picture.
 */
import { smbListDir, type SmbEntry } from '../smb.js';
import { isGenericTargetName } from './genericTarget.js';

/** The field assumed when a profile has no optical configuration: the Seestar's own 2.5 degrees across. */
export const DEFAULT_FIELD_DEG = 2.5;
import type { TelescopeProfile } from '../telescopes.js';
import { KIND_FOV_DEG } from '../companionGeometry.js';
import { isTelescopeKind } from '../types/telescopeKind.js';
import { recordFor } from '../dsoCatalogData.js';
import { annotateFrame } from '../annotate/catalogQuery.js';
import { approximateWcs, angularSeparationDeg } from '../annotate/wcs.js';
import {
  getObjectFromSubFolder, isSubFolder, normalizeCatalogId, parseFilename, exposureSeconds, sessionNightFor, variantSuffix,
} from '../telescopeFiles.js';

/** A frame this recent means the telescope is imaging; frames arrive once per exposure. */
const MIN_ACTIVE_WINDOW_S = 150;
/** No new frame for this long (or four exposures, if longer) after a capture means it has stopped, not that it is between frames. */
const STALL_MIN_S = 5 * 60;
/** Past this long the capture is over, not stalled: a person ended it. The warning is for the stretch where something went wrong. */
const STALL_MAX_S = 45 * 60;
/** A folder untouched for this long is not being written to (and no stall is still worth reporting), so its files need not be listed. */
const FOLDER_ACTIVE_S = STALL_MAX_S + 5 * 60;
/** The share is asked at most this often; the page polls faster than that. */
const CACHE_MS = 10_000;


export interface Sky { raDeg: number; decDeg: number }

export interface NowImaging {
  /** A frame landed on the share within the last couple of exposures. */
  imaging: boolean;
  /** `share`: what the telescope is writing. `position`: only the catalog object nearest the mount's position. */
  source: 'share' | 'position' | null;
  /** Catalog id to look the object up under, when there is one. */
  objectId: string | null;
  /** What the telescope calls the target (`NGC 925`), when it is imaging. */
  targetName: string | null;
  session: {
    /** Frames of this target in the current observing night. */
    frames: number;
    integrationS: number;
    exposureS: number | null;
    filter: string | null;
    lastFrameAt: string;
    secondsSinceLastFrame: number;
  } | null;
  /**
   * It was capturing and no frame has come for several exposures, but not so long that the night is simply over. Null while frames are
   * arriving, once it has been quiet for a long time, and whenever the mount is parked (a person put it away).
   */
  stalled: { sinceS: number } | null;
  /** How far the mount's position is from the catalog position of `objectId`, arcminutes. */
  offsetArcmin: number | null;
  /** The last go to or start failed and the mount has not moved since, so it may not be pointing at `objectId`. */
  aimUnconfirmed?: boolean;
  /** `unavailable` means the telescope's share could not be read, so "nothing is being imaged" is not a safe conclusion. */
  shareState: 'ok' | 'unavailable';
  /** Set while the wide camera is capturing Star Trails: the picture is of the sky, not of the catalog object the mount points at. */
  wide?: { kind: 'startrails' | 'wide'; elapsedS: number | null } | null;
  /** Set while the telescope shows the Moon, the Sun or a planet: the view is of that body, not of the catalog object the mount points at. */
  solar?: { name: string } | null;
}

/** One sub-frame of the current night, as the share lists it. */
export interface ShareFrame {
  name: string;
  mtimeMs: number;
  exposureS: number | null;
}

export interface ShareReading {
  imaging: boolean;
  folder: string;
  target: string;
  session: NonNullable<NowImaging['session']>;
  /** Tonight's frames of this target, oldest first. */
  frames: ShareFrame[];
}

const cache = new Map<string, { at: number; reading: ShareReading | null }>();

const LIGHT_FRAME = /^Light_.*\.fits?$/i;

/**
 * A frame the telescope would not stack is named `Light_M106_10.0s_IRCUT_failed_<time>.fit`. The marker is no part of the target's name, and
 * left in, the whole stem was taken for it.
 */
const parseLight = (name: string) => parseFilename(name.replace(/_failed(?=_\d{8}-\d{6}\.)/i, ''));

function mtimeMs(entry: SmbEntry): number {
  return Date.parse(entry.mtime ?? '') || 0;
}

/** The newest `<target>_sub` folder and whether it is being written to; null when no folder is. Throws when the share cannot be read. */
async function readShare(profile: TelescopeProfile, now: number): Promise<ShareReading | null> {
  const top = await smbListDir('MyWorks', profile);
  const subs = top.filter(e => e.type === 'dir' && isSubFolder(e.name)).sort((a, b) => mtimeMs(b) - mtimeMs(a));
  const newest = subs[0];
  if (!newest) return null;
  const folderTime = mtimeMs(newest);
  // A listing that carries no folder times cannot say which folder is newest; guessing would name the wrong object.
  if (folderTime === 0) throw new Error('The telescope share does not report folder times, so the newest folder cannot be told.');
  if (now - folderTime > FOLDER_ACTIVE_S * 1000) return null;

  const files = await smbListDir(`MyWorks/${newest.name}`, profile);
  const frames = files
    .filter(e => e.type === 'file' && LIGHT_FRAME.test(e.name))
    .map(entry => ({ entry, parsed: parseLight(entry.name) }))
    .filter(f => f.parsed.type === 'sub')
    .sort((a, b) => (a.parsed.timestamp ?? '').localeCompare(b.parsed.timestamp ?? '') || mtimeMs(a.entry) - mtimeMs(b.entry));
  const last = frames[frames.length - 1];
  if (!last) return null;

  const night = sessionNightFor(last.parsed);
  const tonight = night ? frames.filter(f => sessionNightFor(f.parsed) === night) : [last];
  const exposureOf = (f: { parsed: { exposure?: string } }): number | null => exposureSeconds(f.parsed.exposure);
  const exposureS = exposureOf(last);
  const integrationS = tonight.reduce((sum, f) => sum + (exposureOf(f) ?? exposureS ?? 0), 0);
  const lastTime = mtimeMs(last.entry);
  const since = lastTime ? Math.max(0, Math.round((now - lastTime) / 1000)) : Number.POSITIVE_INFINITY;
  const window = Math.max(MIN_ACTIVE_WINDOW_S, (exposureS ?? 0) * 3);

  return {
    imaging: since <= window,
    frames: tonight.map(f => ({ name: f.entry.name, mtimeMs: mtimeMs(f.entry), exposureS: exposureOf(f) })),
    folder: newest.name,
    target: last.parsed.target || getObjectFromSubFolder(newest.name),
    session: {
      frames: tonight.length,
      integrationS,
      exposureS,
      filter: last.parsed.filter ?? null,
      lastFrameAt: new Date(lastTime || now).toISOString(),
      secondsSinceLastFrame: Number.isFinite(since) ? since : 0,
    },
  };
}

/** How long a quiet capture waits before it is called stalled: five minutes, or four exposures when those are longer. */
export function stallAfterS(exposureS: number | null): number {
  return Math.max(STALL_MIN_S, (exposureS ?? 0) * 4);
}

/**
 * The reading as the run going now sees it: a run that has just started has not waited since the last frame of the run before it,
 * only since it began.
 */
export function sinceRunStart(reading: ShareReading | null, runStartedAtMs: number | null): ShareReading | null {
  if (!reading || runStartedAtMs === null || !(runStartedAtMs > Date.parse(reading.session.lastFrameAt))) return reading;
  return { ...reading, session: { ...reading.session, lastFrameAt: new Date(runStartedAtMs).toISOString() } };
}

/** Seconds a capture has been stalled, or null when it is not (frames arriving, nothing recent, or long over). */
export function stalledSinceS(reading: ShareReading | null, now: number): number | null {
  if (!reading || reading.imaging) return null;
  const last = Date.parse(reading.session.lastFrameAt);
  if (!Number.isFinite(last)) return null;
  const since = Math.round((now - last) / 1000);
  return since >= stallAfterS(reading.session.exposureS) && since <= STALL_MAX_S ? since : null;
}

/** The share as it is now: what is being written and tonight's frames. Throws when the share cannot be read. */
export function getShareReading(profile: TelescopeProfile, now: number = Date.now()): Promise<ShareReading | null> {
  return cachedShare(profile, now);
}

async function cachedShare(profile: TelescopeProfile, now: number): Promise<ShareReading | null> {
  const hit = cache.get(profile.id);
  if (hit && now - hit.at < CACHE_MS) return hit.reading;
  const reading = await readShare(profile, now);
  cache.set(profile.id, { at: now, reading });
  return reading;
}

/**
 * The catalog object nearest the middle of the field the mount is pointing at, or null when the field holds none. The field is the
 * telescope's own (a portrait frame), north up: the same guess the Annotate tool makes for a picture that has not been solved.
 */
export function nearestObject(position: Sky, longSideDeg: number): { id: string; label: string } | null {
  const width = 1080;
  const height = 1920;
  const wcs = approximateWcs({ raDeg: position.raDeg, decDeg: position.decDeg, width, height, longSideDeg });
  const found = annotateFrame(wcs, { limit: 40 });
  let best: { id: string; label: string; distance: number } | null = null;
  for (const a of found) {
    const distance = Math.hypot(a.x - width / 2, a.y - height / 2);
    if (!best || distance < best.distance) best = { id: a.id, label: a.label, distance };
  }
  return best ? { id: best.id, label: best.label } : null;
}

/** Arcminutes between a position and a catalog object's own position, or null when the catalog has none for it. */
export function offsetFromObject(position: Sky, objectId: string): number | null {
  const record = recordFor(objectId);
  if (!record || record.ra == null || record.dec == null) return null;
  return angularSeparationDeg(position.raDeg, position.decDeg, record.ra * 15, record.dec) * 60;
}

export interface NowImagingRequest {
  profile: TelescopeProfile;
  /** The mount's position (J2000), or null while it is not connected. */
  position: Sky | null;
  /** The mount is parked: a person put it away, so a quiet share is not a stall. */
  parked?: boolean;
  /**
   * Whether the telescope itself says it is stacking. False means it is only previewing (or stopped), and no frames are written while it
   * previews, so a quiet share is not a stall. Null or left out when that could not be read, and the quiet share is still reported.
   */
  stacking?: boolean | null;
  /**
   * When Nebulis stopped the telescope's own run (or saw it end). A frame older than this was written before the stop, so it
   * does not mean the telescope is still imaging, even though it is only a minute or two old.
   */
  stoppedAtMs?: number | null;
  /** When the run Nebulis has going began, or null. Frames older than this belong to an earlier run. */
  runStartedAtMs?: number | null;
  /** The telescope says no view is running at all, so nothing is being imaged however new the last frame is. */
  idle?: boolean;
  now?: number;
}

/** A frame can still land on the share a moment after the stop was accepted. */
const STOP_SLACK_MS = 5000;

/** A mosaic's folder and frames carry "_mosaic": the mount is meant to move from panel to panel, so its distance from the target is not an error. */
function isMosaicName(name: string | null | undefined): boolean {
  return name !== null && name !== undefined && /^_mosai[ck]$/i.test(variantSuffix(name));
}

export async function getNowImaging({ profile, position, parked = false, stacking = null, stoppedAtMs = null, runStartedAtMs = null, idle = false, now = Date.now() }: NowImagingRequest): Promise<NowImaging> {
  const fov = isTelescopeKind(profile.kind) ? KIND_FOV_DEG[profile.kind] : undefined;
  const longSideDeg = fov ? Math.max(fov.widthDeg, fov.heightDeg) : DEFAULT_FIELD_DEG;

  let share: ShareReading | null = null;
  let shareState: NowImaging['shareState'] = 'ok';
  try {
    share = await cachedShare(profile, now);
  } catch {
    // The share is not readable (a telescope on a network without SMB): the position can still say something.
    share = null;
    shareState = 'unavailable';
  }

  const near = position ? nearestObject(position, longSideDeg) : null;
  // Stopped by a person after the newest frame: the share's "recent frame" is leftover, and the stop is no stall either.
  const lastFrameMs = share ? Date.parse(share.session.lastFrameAt) : Number.NaN;
  const stoppedSince = stoppedAtMs !== null && Number.isFinite(lastFrameMs) && lastFrameMs <= stoppedAtMs + STOP_SLACK_MS;
  if (share?.imaging && !stoppedSince && !idle) {
    // The telescope's own pipeline may only know it is writing "Target": identify it from the mount's position instead.
    const named = normalizeCatalogId(share.target) || null;
    const generic = isGenericTargetName(share.target);
    const objectId = (generic ? null : named) ?? near?.id ?? null;
    return {
      imaging: true,
      source: 'share',
      objectId,
      targetName: generic && near ? near.label : share.target,
      session: share.session,
      stalled: null,
      // The mount is on a panel, not the middle of the target: the offset would only say the mosaic is doing its job.
      offsetArcmin: position && objectId && !isMosaicName(share.target) ? offsetFromObject(position, objectId) : null,
      shareState,
    };
  }

  // A quiet share only means something when a stack should be writing frames. A telescope that is only previewing, or that someone
  // stopped, writes none, and warning over it held "No frames for 29 min" on the page until the 45-minute mark.
  const stalledSince = stoppedSince || idle || stacking === false ? null : stalledSinceS(sinceRunStart(share, runStartedAtMs), now);
  return {
    imaging: false,
    source: near ? 'position' : null,
    objectId: near?.id ?? null,
    targetName: null,
    session: null,
    // The share's last capture can have stopped abruptly: say so, with the folder's own name for it.
    stalled: !parked && stalledSince !== null ? { sinceS: stalledSince } : null,
    offsetArcmin: position && near ? offsetFromObject(position, near.id) : null,
    shareState,
  };
}
