import { createHash } from 'node:crypto';
import type { TelescopeProfile } from '../telescopes.js';
import { log } from '../logger.js';
import { DEFAULT_BRIGHTNESS, prepareScopePicture, renderPicture, type Brightness, type LinearPicture } from './render.js';
import sharp from 'sharp';
import { getScopeLink, type ScopeEvent } from '../seestar/scopeLink.js';
import { getTelemetry } from '../seestar/telemetry.js';
import { wideIsStacking } from '../seestar/wideCapture.js';
import { CURRENT_IMAGE, STACKED_IMAGE, IMAGING_PORT, WIDE_IMAGING_PORT, fetchScopeStack, isScopeJpeg } from './scopeStack.js';
import { stopPreview } from '../seestar/native/previewView.js';
import { RtspFrameReader, rtspUrlFor } from './rtspFrames.js';
import type { ScopeTelemetry } from '../seestar/telemetry.js';

/**
 * What the picture is of: the telephoto's stack (`main`), the wide-angle camera that frames the sky (`wide`), or the telephoto's own
 * live frame with no stacking (`view`).
 */
export type LiveStackCamera = 'main' | 'wide' | 'view';
export const isLiveStackCamera = (value: unknown): value is LiveStackCamera => value === 'main' || value === 'wide' || value === 'view';

/**
 * How often the main camera is asked for its picture, ms. While the telescope stacks, the stack is tens of megabytes over Wi-Fi and a
 * new one exists once per exposure, so it is asked for at the exposure's pace and never faster than STACK_MIN_POLL_MS. Otherwise it is
 * the live frame, a JPEG of under a megabyte that took about 1.2 s to arrive when measured on an S50 Pro, asked for as fast as it can,
 * about once a second as the Seestar app's own preview does. When the scope cannot be read to tell which, the old, slow pace stands.
 */
const STACK_MIN_POLL_MS = 5_000;
const LIVE_FRAME_POLL_MS = 1_000;
const UNKNOWN_POLL_MS = 20_000;
/** A folded arm points at nothing, so no picture is fetched; the telescope is only looked at this often to notice the arm opening. */
const PARKED_POLL_MS = 5_000;
/** The exposure assumed for a stack that does not say its own. */
const DEFAULT_EXPOSURE_MS = 10_000;
/** The wide-angle preview is small and changes every exposure, so it is asked for more often. */
const WIDE_POLL_MS = 5_000;
/** The live view is the frame being taken now, so it is asked for as fast as the camera preview: about once a second. */
const VIEW_POLL_MS = 1_000;
/** A video stream's newest frame is already in memory, so it is checked twice a second: a change on the telescope shows up that much sooner. */
const VIDEO_POLL_MS = 500;
/**
 * While stacking, the telescope tells us when a frame has been stacked (a `Stack` event in state `frame_complete`), and that is when the
 * stack is asked for. The timer is only the safety net for a missed event, so it waits this many exposures.
 */
const STACK_FALLBACK_EXPOSURES = 1.5;
/** Two asks for the stack are at least this far apart, so a burst of events costs one transfer of tens of megabytes. */
const FRAME_MIN_GAP_MS = 1_500;
/** The telescope may not have the new stack ready the moment it says so: an ask that finds the old one tries once more after this. */
const FRAME_RETRY_MS = 1_000;
/** The picture is fetched only while someone is looking: a page that has not asked for the status in this long is gone. */
const WATCH_TTL_MS = 90_000;

/**
 * The Moon, Sun and planet views stream video once they reach their RTSP stage, and the imaging port stops sending new pictures. The
 * stage is in the telemetry the pages already poll, on the main view or on the second one the planet view runs as.
 */
export const isVideoStage = (telemetry: ScopeTelemetry): boolean =>
  (telemetry.activity.stages ?? []).includes('RTSP') || (telemetry.activity.secondView?.stages ?? []).includes('RTSP');

/** One video reader per stream, shared by a telescope's main and live-view sessions so the scope serves one stream, not two. */
const videoReaders = new Map<string, RtspFrameReader>();
function videoReaderFor(host: string, camera: 'main' | 'wide'): RtspFrameReader {
  const url = rtspUrlFor(host, camera);
  let reader = videoReaders.get(url);
  if (!reader) { reader = new RtspFrameReader(url); videoReaders.set(url, reader); }
  return reader;
}

export interface LiveStackStatus {
  running: boolean;
  /** Someone paused it on purpose. It stays off, for every viewer, until it is resumed. */
  paused: boolean;
  /** A picture is ready to fetch. */
  hasImage: boolean;
  /**
   * When the picture last changed. Null with a picture means its age is not known: the telescope was already holding it when it was
   * first asked, and the frame carries no time of its own.
   */
  imageAt: string | null;
  startedAt: string | null;
  width: number | null;
  height: number | null;
  /** Changes whenever the picture does. */
  version: number;
  error: string | null;
}

/** Shows the stack a Seestar is building, as its own app builds it: asked for over the imaging port and drawn here. One per telescope. */
export class LiveStackSession {
  private running = false;
  private paused = false;
  private lastWatchedMs = 0;
  private timer: NodeJS.Timeout | null = null;
  /** Bumped whenever polling starts or stops, so a pass that was in flight cannot schedule a second chain after a restart. */
  private generation = 0;
  /** Whether the main camera's telescope is stacking, from its own report. Null until it has been read; kept when a read fails. */
  private stacking: boolean | null = null;
  private exposureMs = DEFAULT_EXPOSURE_MS;
  /** The arm is folded (parked). The frame it holds is dark and of nothing, so the main camera does not ask for one. */
  private parked = false;
  /** The telescope shows a Moon, Sun or planet view and streams it as video: the picture comes from that stream, not the imaging port. */
  private videoStage = false;
  private busy = false;
  /** Stops listening to the telescope's frame events. */
  private unlistenFrames: (() => void) | null = null;
  private lastCycleMs = 0;
  /** A frame landed while an ask was in flight: ask again as soon as it is done. */
  private frameWhileBusy = false;
  private frameRetried = false;
  private lastFrameEventMs = 0;
  private startedAtMs = 0;
  private error: string | null = null;
  private hash: string | null = null;
  /** Whether the wide camera was last seen stacking; kept when the scope cannot be read for a moment, so the picture does not flip back. */
  private wideStacking = false;
  /** The picture as linear pixels, so a change of brightness redraws it without asking the scope again. */
  private picture: LinearPicture | null = null;
  /** The picture when the firmware sent it already stretched. Drawn as it is: the brightness setting does not apply to it. */
  private jpeg: Buffer | null = null;
  private jpegSize: { width: number; height: number } | null = null;
  private pictureAt: number | null = null;
  /** The telescope has answered since polling last began, so a picture that differs from then on is one that was just made. */
  private answered = false;
  private version = 0;
  private readonly rendered = new Map<string, Buffer>();

  constructor(private readonly profile: TelescopeProfile, private readonly camera: LiveStackCamera = 'main') {}

  status(): LiveStackStatus {
    return {
      running: this.running,
      paused: this.paused,
      hasImage: this.picture !== null || this.jpeg !== null,
      imageAt: this.pictureAt ? new Date(this.pictureAt).toISOString() : null,
      startedAt: this.startedAtMs ? new Date(this.startedAtMs).toISOString() : null,
      width: this.picture?.width ?? this.jpegSize?.width ?? null,
      height: this.picture?.height ?? this.jpegSize?.height ?? null,
      version: this.version,
      error: this.error,
    };
  }

  /** Someone is looking at the page. Keeps the polling going; with no one looking it stops by itself. */
  touch(): void { this.lastWatchedMs = Date.now(); }

  /**
   * A viewer opened the page: start fetching, unless it was paused on purpose. Safe to call every time a page loads; it does nothing
   * when it is already running or paused.
   */
  watch(): void {
    this.touch();
    if (this.running || this.paused) return;
    this.begin();
  }

  /** Resume after a pause, or start for the first time. */
  start(): void {
    this.paused = false;
    this.touch();
    if (this.running) return;
    this.begin();
  }

  /** Pause on purpose: stops asking the scope and stays off until [start]. The last picture stays, so it can still be looked at. */
  stop(): void {
    this.paused = true;
    this.halt();
  }

  private begin(): void {
    this.running = true;
    this.startedAtMs = Date.now();
    this.error = null;
    this.answered = false;
    // What it was doing when last looked at, perhaps last night, says nothing about the frame it holds now.
    this.stacking = null;
    this.wideStacking = false;
    const generation = ++this.generation;
    this.listenForFrames();
    void this.cycle(generation);
  }

  private halt(): void {
    // Nobody is watching the live view any more: a preview that Nebulis started must not keep the camera exposing for no one.
    if (this.camera === 'view') void stopPreview(this.profile.id, getScopeLink(this.profile.hostname.trim()));
    this.running = false;
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unlistenFrames?.();
    this.unlistenFrames = null;
  }

  /** The main camera's stack is fetched when the telescope says a frame was stacked, not on a timer's schedule. */
  private listenForFrames(): void {
    if (this.camera !== 'main' || this.unlistenFrames) return;
    const link = getScopeLink(this.profile.hostname.trim());
    const onEvent = (event: ScopeEvent): void => {
      if (event.Event === 'Stack' && event.state === 'frame_complete') this.frameLanded();
    };
    link.on('event', onEvent);
    this.unlistenFrames = () => { link.off('event', onEvent); };
  }

  /**
   * A frame was just stacked. Ask for the stack now, unless an ask is already running (it is repeated as soon as that one ends), one was
   * made less than FRAME_MIN_GAP_MS ago (the next one waits out the gap), or the telescope is not stacking for us to show.
   */
  private frameLanded(): void {
    if (!this.running || this.idleParked() || this.videoStage || this.stacking === false) return;
    this.lastFrameEventMs = Date.now();
    this.frameRetried = false;
    if (this.busy) { this.frameWhileBusy = true; return; }
    const wait = Math.max(0, FRAME_MIN_GAP_MS - (Date.now() - this.lastCycleMs));
    if (this.timer) clearTimeout(this.timer);
    const generation = this.generation;
    this.timer = setTimeout(() => void this.cycle(generation, true), wait);
  }

  /** One pass, then the next one after the delay that suits what the telescope is doing now. */
  private async cycle(generation: number, fromFrame = false): Promise<void> {
    const askedAt = Date.now();
    this.lastCycleMs = askedAt;
    const before = this.version;
    await this.tick();
    if (!this.running || generation !== this.generation) return;
    const changed = this.version !== before;
    if (fromFrame && changed) log.debug({ telescope: this.profile.id, ms: Date.now() - this.lastFrameEventMs }, '[live-stack] new picture after a stacked frame');
    let delay = this.nextDelayMs(askedAt);
    if (this.frameWhileBusy) {
      // A frame was stacked while this ask was running: its stack may not be in what we just got.
      this.frameWhileBusy = false;
      delay = Math.max(0, FRAME_MIN_GAP_MS - (Date.now() - askedAt));
    } else if (fromFrame && !changed && !this.frameRetried) {
      // The telescope said a frame was stacked but still sent the old stack: it is a moment behind its own event.
      this.frameRetried = true;
      delay = FRAME_RETRY_MS;
    }
    this.timer = setTimeout(() => void this.cycle(generation), delay);
  }

  /**
   * The wait before the next ask. The live frame's wait is what is left of its interval once the fetch is done, so a slow transfer does
   * not push the preview back: it stays as close to one a second as the telescope's Wi-Fi allows. The stack's wait starts after the
   * fetch instead, so the next ask finds a new frame rather than pulling the same tens of megabytes again.
   */
  private nextDelayMs(askedAt: number): number {
    const leftOf = (intervalMs: number): number => Math.max(0, intervalMs - (Date.now() - askedAt));
    if (this.videoStage) return leftOf(VIDEO_POLL_MS);
    if (this.camera === 'wide') return WIDE_POLL_MS;
    if (this.camera === 'view') return leftOf(VIEW_POLL_MS);
    if (this.idleParked()) return PARKED_POLL_MS;
    if (this.stacking === null) return UNKNOWN_POLL_MS;
    // Stacking: the frame events trigger the ask, so the timer is only the net under them. Without them (a wide or view session) it is the exposure.
    if (this.stacking) return Math.max(STACK_MIN_POLL_MS, this.unlistenFrames ? this.exposureMs * STACK_FALLBACK_EXPOSURES : this.exposureMs);
    return leftOf(LIVE_FRAME_POLL_MS);
  }

  /** The main camera's telescope is folded and doing nothing that makes a picture. */
  private idleParked(): boolean { return this.camera === 'main' && this.parked && this.stacking !== true && !this.videoStage; }

  /** Whether the telescope is stacking and with what exposure, from the snapshot the pages already poll. A failed read leaves the last answer. */
  private async readStackState(host: string): Promise<void> {
    try {
      const telemetry = await getTelemetry(getScopeLink(host));
      this.videoStage = isVideoStage(telemetry);
      this.parked = telemetry.mount.armClosed === true;
      const stack = telemetry.activity.stack;
      this.stacking = Boolean(stack);
      if (stack?.exposureSec && stack.exposureSec > 0) this.exposureMs = stack.exposureSec * 1000;
    } catch {
      // Not readable this time: the last answer stands.
    }
  }

  /**
   * Whether the picture is the scope's stack (or its video of a planet) right now. When it is not stacking, the picture is the single frame
   * the scope is looking at, which is dark: fine to look at, but not something to keep as a session's picture.
   */
  showsStack(): boolean { return this.stacking === true || this.videoStage; }

  /** The picture as a JPEG, or null before the scope has sent one. */
  async preview(brightness: Brightness = DEFAULT_BRIGHTNESS, maxWidth = 1080): Promise<Buffer | null> {
    if (this.jpeg) {
      const jpeg = this.jpeg;
      return maxWidth > 0 ? sharp(jpeg).resize({ width: maxWidth, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer() : jpeg;
    }
    const picture = this.picture;
    if (!picture) return null;
    const key = `${this.version}:${brightness}:${maxWidth}`;
    const hit = this.rendered.get(key);
    if (hit) return hit;
    const jpeg = await renderPicture(picture, brightness, maxWidth);
    // Only the newest picture's renderings are worth keeping.
    for (const k of this.rendered.keys()) if (!k.startsWith(`${this.version}:`)) this.rendered.delete(k);
    this.rendered.set(key, jpeg);
    // The UI asks for a handful of sizes; keep a hard ceiling so a scripted client cannot grow this map.
    for (const k of this.rendered.keys()) {
      if (this.rendered.size <= 12) break;
      this.rendered.delete(k);
    }
    return jpeg;
  }

  /** Whether the telescope is streaming video now (a Moon, Sun or planet view). The wide picture has its own stream, so the wide session asks too. */
  private async readVideoStage(host: string): Promise<void> {
    try {
      this.videoStage = isVideoStage(await getTelemetry(getScopeLink(host)));
    } catch {
      // Not readable this time: the last answer stands.
    }
  }

  /** Whether the wide camera's own view is stacking right now (Star Trails), as the scope reports it. */
  private async wideStackingNow(host: string): Promise<boolean> {
    try {
      this.wideStacking = wideIsStacking(await getTelemetry(getScopeLink(host)));
    } catch {
      // Not readable this time: the last answer stands.
    }
    return this.wideStacking;
  }

  /** The newest frame of the telescope's video stream, kept when it changed. The reader stops by itself once nobody asks for frames. */
  private async takeVideoFrame(host: string, camera: 'main' | 'wide'): Promise<void> {
    const reader = videoReaderFor(host, camera);
    const jpeg = reader.latest();
    if (jpeg) {
      const hash = createHash('sha1').update(jpeg).digest('hex');
      if (hash !== this.hash) {
        // The header read is cheap, and the size changes when the stream does (the imaging port's picture before it was another size).
        const meta = await sharp(jpeg).metadata();
        this.jpegSize = { width: meta.width ?? 0, height: meta.height ?? 0 };
        this.jpeg = jpeg;
        this.picture = null;
        this.hash = hash;
        this.pictureAt = Date.now();
        this.version++;
      }
    }
    this.error = jpeg ? null : reader.error;
  }

  /** Asks the scope for its stack, and keeps it only when it has changed. */
  private async tick(): Promise<void> {
    if (!this.running || this.busy) return;
    // Nobody has looked for a while (the page was closed): stop quietly. The next page load starts it again.
    if (Date.now() - this.lastWatchedMs > WATCH_TTL_MS) { this.halt(); return; }
    this.busy = true;
    try {
      // The scope's stack when its own app is stacking, otherwise the frame it is looking at, so the view is not empty between runs.
      const host = this.profile.hostname.trim();
      if (this.camera === 'wide') await this.readVideoStage(host);
      else await this.readStackState(host);
      // Parked: nothing to fetch. The last picture stays; the page says the telescope is parked.
      if (this.idleParked()) { this.error = null; return; }
      if (this.videoStage) {
        await this.takeVideoFrame(host, this.camera === 'wide' ? 'wide' : 'main');
        return;
      }
      const stack = this.camera === 'wide'
        // The wide-angle camera shows its current frame, except in Star Trails mode, where the picture that matters is the stack of
        // them: the trails so far. The scope hands that over on the same port.
        ? await (await this.wideStackingNow(host)
          ? fetchScopeStack(host, 20_000, WIDE_IMAGING_PORT, { method: STACKED_IMAGE, fallback: CURRENT_IMAGE })
          : fetchScopeStack(host, 20_000, WIDE_IMAGING_PORT, { method: CURRENT_IMAGE, fallback: STACKED_IMAGE }))
        // The live view never takes the stack: it is the frame the camera is taking now, or nothing.
        : this.camera === 'view'
          ? await fetchScopeStack(host, 20_000, IMAGING_PORT, { method: CURRENT_IMAGE })
          // Not stacking: the frame the scope is looking at, which is small. The stack is only asked for while there is one.
          : this.stacking === false
            ? await fetchScopeStack(host, 20_000, IMAGING_PORT, { method: CURRENT_IMAGE })
            : await fetchScopeStack(host, undefined, IMAGING_PORT, { fallback: CURRENT_IMAGE });
      if (stack) {
        const hash = createHash('sha1').update(isScopeJpeg(stack) ? stack.jpeg : stack.raw).digest('hex');
        if (hash !== this.hash) {
          if (isScopeJpeg(stack)) {
            const meta = await sharp(stack.jpeg).metadata();
            this.jpegSize = { width: meta.width ?? 0, height: meta.height ?? 0 };
            this.jpeg = stack.jpeg;
            this.picture = null;
          } else {
            this.picture = prepareScopePicture(stack.raw, stack.width, stack.height, stack.channels);
            this.jpeg = null;
            this.jpegSize = null;
          }
          this.hash = hash;
          // The scope hands over the last frame it holds, however old. It is from now only if it appeared while being watched, or the
          // telescope is stacking it.
          const current = this.answered || (this.camera === 'wide' ? this.wideStacking : this.stacking === true);
          this.pictureAt = current ? Date.now() : null;
          this.version++;
        }
      }
      this.answered = true;
      this.error = null;
    } catch (err) {
      this.error = err instanceof Error ? err.message : String(err);
      log.warn({ err, telescope: this.profile.id }, '[live-stack] could not get the scope stack');
    } finally {
      this.busy = false;
    }
  }
}

const sessions = new Map<string, LiveStackSession>();

/** Forget a telescope's live-stack sessions, for a profile that was edited or removed. */
export function dropLiveStack(profileId: string): void {
  const main = sessions.get(profileId);
  main?.stop();
  sessions.delete(profileId);
  const wide = sessions.get(`${profileId}:wide`);
  wide?.stop();
  sessions.delete(`${profileId}:wide`);
  const view = sessions.get(`${profileId}:view`);
  view?.stop();
  sessions.delete(`${profileId}:view`);
}

/** The telescope's stack session if a page has opened one, without opening one. For readers that must never start a fetch. */
export function peekLiveStack(profileId: string): LiveStackSession | null {
  return sessions.get(profileId) ?? null;
}

export function getLiveStack(profile: TelescopeProfile, camera: LiveStackCamera = 'main'): LiveStackSession {
  const key = camera === 'main' ? profile.id : `${profile.id}:${camera}`;
  let session = sessions.get(key);
  if (!session) { session = new LiveStackSession(profile, camera); sessions.set(key, session); }
  return session;
}
