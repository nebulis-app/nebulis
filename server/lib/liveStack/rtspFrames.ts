import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { Readable } from 'node:stream';
import { log } from '../logger.js';

/**
 * The Seestar's live video stream. The Moon, Sun and planet views do not stack: once the view reaches its `RTSP` stage the camera
 * streams H.264 here (1080 x 1920 at 30 fps on an S50 Pro, firmware 9.75), and the imaging port stops sending new pictures. The zoom of
 * the planet view (`rtsp_roi_scale`) is a crop of this stream, so it only shows here.
 */
export const RTSP_PORT = 4554;
/** The wide field camera streams on its own port, in the same format (checked on an S50 Pro, fw 9.75, 2026-11-14). */
export const WIDE_RTSP_PORT = 4555;
export const rtspUrlFor = (host: string, camera: 'main' | 'wide' = 'main'): string => `rtsp://${host}:${camera === 'wide' ? WIDE_RTSP_PORT : RTSP_PORT}/stream`;

/** Pictures decoded from the stream per second. The page asks about twice a second; five keeps a change (a zoom) from waiting on the next one. */
const FRAMES_PER_SECOND = 5;
/** Wait before starting ffmpeg again after it ended on its own (the view stopped, Wi-Fi dropped). */
const RESTART_MS = 3_000;
/** A reader nobody has asked for a picture in this long is stopped, so a forgotten one does not hold the stream open. */
const IDLE_MS = 30_000;
/** A JPEG larger than this is not one of ours; the buffer is dropped rather than grown without end. */
const MAX_FRAME_BYTES = 8 * 1024 * 1024;

/** ffmpeg from FFMPEG_PATH, else the usual install places (a launchd or Docker PATH can miss Homebrew), else whatever PATH finds. */
function ffmpegPath(): string {
  const configured = process.env.FFMPEG_PATH?.trim();
  if (configured) return configured;
  return ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg'].find(path => existsSync(path)) ?? 'ffmpeg';
}

/**
 * Splits ffmpeg's MJPEG output into whole JPEGs. A JPEG runs from FFD8 to FFD9, and inside its entropy-coded data every FF is stuffed
 * (FF00), so FFD9 only ever marks the end. Only the newest complete picture is kept.
 */
export class JpegSplitter {
  private pending: Buffer = Buffer.alloc(0);

  /** Takes a chunk of the stream and answers with the newest JPEG it completed, or null. */
  push(chunk: Buffer): Buffer | null {
    this.pending = this.pending.length === 0 ? chunk : Buffer.concat([this.pending, chunk]);
    let newest: Buffer | null = null;
    for (;;) {
      const start = this.pending.indexOf(SOI);
      if (start < 0) { this.pending = Buffer.alloc(0); break; }
      const end = this.pending.indexOf(EOI, start + 2);
      if (end < 0) {
        this.pending = start === 0 ? this.pending : this.pending.subarray(start);
        if (this.pending.length > MAX_FRAME_BYTES) this.pending = Buffer.alloc(0);
        break;
      }
      newest = Buffer.from(this.pending.subarray(start, end + 2));
      this.pending = this.pending.subarray(end + 2);
    }
    return newest;
  }
}
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);

/**
 * ffmpeg's arguments for a stream. `arrivalClock` is for a camera whose own clock cannot be trusted: a DWARF stamps its frames 1/30 s
 * apart whatever the exposure, so with two frames a second at night its clock runs 15 times slow. Picking frames by it dropped five of
 * every six and showed the rest seconds late, and the start waited 20 s for enough "seconds" of video. With it, frames are timed as they
 * arrive, each goes out at once, up to the same rate, and the start does not wait. Measured on a DWARF 3, 2026-12-22.
 */
export function ffmpegArgs(url: string, silenceMs: number, arrivalClock: boolean): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-fflags', 'nobuffer', '-flags', 'low_delay',
    ...(arrivalClock ? ['-use_wallclock_as_timestamps', '1', '-analyzeduration', '500000', '-fpsprobesize', '0'] : []),
    '-rtsp_transport', 'tcp', '-timeout', String(silenceMs * 1000),
    '-i', url,
    '-an',
    ...(arrivalClock
      ? ['-vf', `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${1 / FRAMES_PER_SECOND})'`, '-fps_mode', 'passthrough']
      : ['-vf', `fps=${FRAMES_PER_SECOND}`]),
    '-c:v', 'mjpeg', '-q:v', '4', ...(arrivalClock ? ['-flush_packets', '1'] : []), '-f', 'image2pipe', 'pipe:1',
  ];
}

/** One telescope's video stream, decoded by ffmpeg into JPEGs. It starts on the first ask and keeps itself running until stopped. */
export class RtspFrameReader {
  private child: ChildProcessByStdio<null, Readable, Readable> | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private wanted = false;
  private lastAskedMs = 0;
  private jpeg: Buffer | null = null;
  private stderrTail = '';
  /** Why there is no picture, in a sentence for the page; null while frames arrive. */
  error: string | null = null;

  /**
   * @param silenceMs how long the stream may send nothing before it counts as dropped. A Seestar streams all the time; a DWARF
   *   sends one picture per exposure while it shoots, up to 120 s apart.
   * @param arrivalClock time the frames by their arrival, not by the stream's clock (see ffmpegArgs).
   */
  constructor(private readonly url: string, private readonly silenceMs = 10_000, private readonly arrivalClock = false) {}

  /** The newest picture from the stream, starting the stream if it is not running. Null until the first frame arrives. */
  latest(): Buffer | null {
    this.lastAskedMs = Date.now();
    if (!this.wanted) { this.wanted = true; this.spawn(); }
    return this.jpeg;
  }

  stop(): void {
    this.wanted = false;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) child.kill('SIGTERM');
    this.jpeg = null;
  }

  private spawn(): void {
    if (!this.wanted || this.child) return;
    const splitter = new JpegSplitter();
    this.stderrTail = '';
    let child: ChildProcessByStdio<null, Readable, Readable>;
    try {
      child = spawn(ffmpegPath(), ffmpegArgs(this.url, this.silenceMs, this.arrivalClock), { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      this.error = `Could not start ffmpeg: ${err instanceof Error ? err.message : String(err)}`;
      this.scheduleRestart();
      return;
    }
    this.child = child;
    child.stdout.on('data', (chunk: Buffer) => {
      const jpeg = splitter.push(chunk);
      if (!jpeg) return;
      this.jpeg = jpeg;
      this.error = null;
      // Nobody is looking any more: let the stream go.
      if (Date.now() - this.lastAskedMs > IDLE_MS) this.stop();
    });
    child.stderr.on('data', (chunk: Buffer) => { this.stderrTail = (this.stderrTail + chunk.toString('utf8')).slice(-500); });
    child.on('error', err => {
      const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
      this.error = missing
        ? 'The planet and Moon views need ffmpeg to show the telescope\'s video. Install ffmpeg, or set FFMPEG_PATH.'
        : `Could not read the telescope's video: ${err.message}`;
    });
    child.on('close', code => {
      if (this.child !== child) return;
      this.child = null;
      if (!this.wanted) return;
      if (!this.error) this.error = `The telescope's video stream ended${this.stderrTail.trim() ? `: ${this.stderrTail.trim().split('\n').pop()}` : ` (ffmpeg exit ${code ?? 'signal'})`}.`;
      log.warn({ url: this.url, code, err: this.error }, '[live-stack] video stream ended');
      this.scheduleRestart();
    });
  }

  private scheduleRestart(): void {
    if (!this.wanted || this.restartTimer) return;
    if (Date.now() - this.lastAskedMs > IDLE_MS) { this.stop(); return; }
    this.restartTimer = setTimeout(() => { this.restartTimer = null; this.spawn(); }, RESTART_MS);
  }
}
