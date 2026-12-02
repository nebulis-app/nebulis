/**
 * Readers for the two text logs an ASIAIR writes into the `log` folder of its storage, one pair per plan run:
 *
 * - `Autorun_Log_<yyyy-MM-dd_HHmmss>.txt`: one line per step, `yyyy/MM/dd HH:mm:ss <message>`, in the ASIAIR's local
 *   time. Blocks open and close with `[Autorun|Begin] <target> Start`, `[AutoFocus|Begin] …`, `[Meridian Flip|End] …`,
 *   and so on. A `_CHN` twin holds the same lines in Chinese and is not read.
 * - `PHD2_GuideLog_<yyyy-MM-dd_HHmmss>.txt`: PHD2's own guide log format (the guider is PHD2 underneath): a header per
 *   guiding run, then one CSV row per guide frame with the star's offset in pixels.
 *
 * Both were read from a real ASIAIR (firmware 45.21) over eleven nights, September to December 2026, including the
 * older wording `Exposure 180.0s image 12#` for a light frame, which later firmware writes as `Light Exposure …`.
 *
 * Nothing here knows about time zones or the database: times stay the local wall clock they were written in
 * (`yyyy-MM-ddTHH:mm:ss`), and captureLog.ts places them.
 */

/** What one Autorun line says, when it says something a night's record keeps. */
export type AutorunEventType =
  | 'target' // a plan's target starts
  | 'shooting' // a batch of lights or flats starts: count, exposure
  | 'light' // one light frame
  | 'flat' // one flat frame
  | 'center' // the target is centred
  | 'center_failed'
  | 'autofocus' // succeeded: position, temperature, reason, curve
  | 'autofocus_failed'
  | 'autofocus_cancelled'
  | 'flip' // meridian flip done
  | 'flip_failed'
  | 'rotate' // the rotator (CAA) turned: from, to
  | 'rotate_failed'
  | 'guide_start'
  | 'guide_stop'
  | 'guide_lost' // guide star lost
  | 'guide_no_star' // no guide star found
  | 'guide_settle_failed'
  | 'guide_calibrated'
  | 'filter'
  | 'slew' // the mount goes to a position: raHours, decDeg
  | 'solve' // a plate solve succeeded: raHours, decDeg, angleDeg, stars
  | 'tracking' // tracking started or stopped: on
  | 'home' // the mount goes back to its home position
  | 'run_end' // the target's run ends: finished, paused or stopped
  | 'shutdown';

export interface AutorunEvent {
  /** Local wall clock of the ASIAIR, `yyyy-MM-ddTHH:mm:ss`. */
  local: string;
  type: AutorunEventType;
  /** The plan target this happened under, when one was running. */
  target: string | null;
  /** The line as the ASIAIR wrote it, without its time. */
  message: string;
  data: Record<string, unknown>;
}

/** The events of a night that are problems worth a line in the logbook. Settling hiccups are not: they happen on most
 *  dithers and the timeline keeps them. */
export const PROBLEM_TYPES: ReadonlySet<AutorunEventType> = new Set<AutorunEventType>([
  'center_failed', 'autofocus_failed', 'flip_failed', 'rotate_failed', 'guide_lost', 'guide_no_star',
]);

const LINE = /^(\d{4})\/(\d\d)\/(\d\d) (\d\d:\d\d:\d\d) (.*)$/;
/** `RA:2h21m45s DEC:+57°12'1"` as hours and degrees. */
const COORDS = /RA:(\d+)h(\d+)m([\d.]+)s DEC:([+-]?)(\d+)°(\d+)'([\d.]+)"/;

export function coordsOf(text: string): { raHours: number; decDeg: number } | null {
  const m = COORDS.exec(text);
  if (!m) return null;
  const dec = Number(m[5]) + Number(m[6]) / 60 + Number(m[7]) / 3600;
  return { raHours: Number(m[1]) + Number(m[2]) / 60 + Number(m[3]) / 3600, decDeg: m[4] === '-' ? -dec : dec };
}
const num = (s: string | undefined): number | null => (s === undefined ? null : Number.isFinite(Number(s)) ? Number(s) : null);

export function parseAutorunLog(text: string): AutorunEvent[] {
  const out: AutorunEvent[] = [];
  let target: string | null = null;
  let curve: { position: number; size: number }[] = [];
  let afStart: { temperatureC: number | null; reason: string } | null = null;
  let afCancelled = false;

  for (const raw of text.split(/\r?\n/)) {
    const m = LINE.exec(raw.trim());
    if (!m) continue;
    const local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}`;
    const msg = m[5].trim();
    const push = (type: AutorunEventType, data: Record<string, unknown> = {}) => out.push({ local, type, target, message: msg, data });
    let x: RegExpExecArray | null;

    if ((x = /^\[Autorun\|Begin\] (.+?) Start$/.exec(msg))) {
      target = x[1].trim();
      push('target', { name: target });
    } else if ((x = /^\[Autorun\|End\] (.+)$/.exec(msg))) {
      push('run_end', { how: /finish/i.test(x[1]) ? 'finished' : /pause/i.test(x[1]) ? 'paused' : 'stopped' });
    } else if ((x = /^Shooting (\d+) (light|flat) frames, (?:exposure ([\d.]+)s|auto-exposure)\s*(?:Bin(\d+))?/i.exec(msg))) {
      push('shooting', { count: Number(x[1]), frameType: x[2].toLowerCase(), exposureSec: num(x[3]), bin: num(x[4]) });
    } else if ((x = /^(?:Light )?Exposure ([\d.]+)s image (\d+)#$/.exec(msg))) {
      push('light', { exposureSec: Number(x[1]), index: Number(x[2]) });
    } else if ((x = /^Flat Exposure ([\d.]+)ms image (\d+)#$/.exec(msg))) {
      push('flat', { exposureMs: Number(x[1]), index: Number(x[2]) });
    } else if (msg === '[AutoCenter|End] The target is centered') {
      push('center');
    } else if ((x = /^\[AutoCenter\|End\] (.*failed.*)$/i.exec(msg))) {
      // `[AutoCenter|End] Cancel` is someone stopping it, not a failure.
      push('center_failed', { reason: x[1] });
    } else if ((x = /^\[AutoFocus\|Begin\] (.*?)(?:, exposure [\d.]+s Bin\d+)?, temperature (-?[\d.]+)℃?$/.exec(msg))) {
      afStart = { reason: x[1], temperatureC: num(x[2]) };
      curve = [];
      afCancelled = false;
    } else if ((x = /star size ([\d.]+) ,\s+EAF position (\d+)/.exec(msg))) {
      const size = Number(x[1]);
      if (size > 0) curve.push({ position: Number(x[2]), size });
    } else if (msg === 'Cancel AF Manually') {
      afCancelled = true;
    } else if ((x = /^Auto focus succeeded, the focused position is (\d+)/.exec(msg))) {
      push('autofocus', { position: Number(x[1]), temperatureC: afStart?.temperatureC ?? null, reason: afStart?.reason ?? null, curve });
    } else if (msg === '[AutoFocus|End] Auto focus failed') {
      push(afCancelled ? 'autofocus_cancelled' : 'autofocus_failed', { temperatureC: afStart?.temperatureC ?? null, reason: afStart?.reason ?? null, curve });
      afStart = null;
    } else if (msg === '[AutoFocus|End] Auto focus succeeded') {
      afStart = null;
    } else if (/^\[Meridian Flip\|End\]/.test(msg)) {
      push(/succeeded/i.test(msg) ? 'flip' : 'flip_failed');
    } else if ((x = /^CAA starts rotating: current angle = (-?[\d.]+), target angle = (-?[\d.]+)/.exec(msg))) {
      push('rotate', { fromDeg: Number(x[1]), toDeg: Number(x[2]) });
    } else if ((x = /^CAA rotation failed:?\s*(.*)$/.exec(msg))) {
      push('rotate_failed', { reason: x[1] || null });
    } else if (msg === '[Guide] Start Guiding') {
      push('guide_start');
    } else if (msg === '[Guide] Stop Guiding') {
      push('guide_stop');
    } else if (msg === '[Guide] Guide star lost') {
      push('guide_lost');
    } else if (/^\[Guide\] Select Guide Star failed/.test(msg)) {
      push('guide_no_star');
    } else if (msg === '[Guide] Settle failed' || msg === '[Guide] Settle Timeout') {
      push('guide_settle_failed', { timeout: msg.endsWith('Timeout') });
    } else if (msg === '[Guide] Calibrate Success') {
      push('guide_calibrated');
    } else if ((x = /^Filter change, (\S+) change to (\S+)/.exec(msg))) {
      push('filter', { from: x[1], to: x[2] });
    } else if (msg.startsWith('Mount slews to target position')) {
      const at = coordsOf(msg);
      if (at) push('slew', at);
    } else if ((x = /^Solve succeeded: .*Angle = (-?[\d.]+), Star number = (\d+)/.exec(msg))) {
      const at = coordsOf(msg);
      if (at) push('solve', { ...at, angleDeg: Number(x[1]), stars: Number(x[2]) });
    } else if (msg === 'Start Tracking' || msg === 'Stop Tracking') {
      push('tracking', { on: msg === 'Start Tracking' });
    } else if (msg === 'Mount GoTo Home POS') {
      push('home');
    } else if (msg === 'Shutdown ASIAIR') {
      push('shutdown');
    }
  }
  return out;
}

/** One guide frame: seconds since the run began, and the star's offset in arc-seconds on each axis. */
export interface GuideFrame {
  t: number;
  ra: number | null;
  dec: number | null;
  /** The frame lost the star (`DROP`): no offset. */
  dropped: boolean;
  /** Taken while the guider was settling after a start, a dither or a flip. */
  settling: boolean;
}

export interface GuideRun {
  /** Local wall clock the run began, `yyyy-MM-ddTHH:mm:ss`. */
  startLocal: string;
  endLocal: string | null;
  pixelScale: number | null;
  exposureMs: number | null;
  pierSide: string | null;
  frames: GuideFrame[];
}

/**
 * The guiding runs of a PHD2 guide log. Calibration sections are skipped: their rows are steps, not guide frames.
 * Offsets are the raw RA and Dec distances (before the guide algorithm), times the run's pixel scale.
 */
export function parseGuideLog(text: string): GuideRun[] {
  const runs: GuideRun[] = [];
  let run: GuideRun | null = null;
  let settling = false;
  const local = (s: string) => s.trim().replace(' ', 'T');

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    let x: RegExpExecArray | null;
    if ((x = /^Guiding Begins at (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/.exec(line))) {
      run = { startLocal: local(x[1]), endLocal: null, pixelScale: null, exposureMs: null, pierSide: null, frames: [] };
      runs.push(run);
      settling = false;
      continue;
    }
    if (!run) continue;
    if ((x = /^Guiding Ends at (\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)/.exec(line))) {
      run.endLocal = local(x[1]);
      run = null;
      continue;
    }
    if ((x = /^Pixel scale = ([\d.]+) arc-sec\/px/.exec(line))) { run.pixelScale = Number(x[1]); continue; }
    if ((x = /^Exposure = (\d+) ms/.exec(line))) { run.exposureMs = Number(x[1]); continue; }
    if ((x = /Pier side = (\w+)/.exec(line))) { run.pierSide = x[1]; continue; }
    if (line.startsWith('INFO: SETTLING STATE CHANGE')) {
      settling = /Settling started/.test(line);
      continue;
    }
    // Frame,Time,mount,dx,dy,RARawDistance,DECRawDistance,…
    if ((x = /^\d+,([\d.]+),"(Mount|DROP)",(.*)$/.exec(line))) {
      const cols = x[3].split(',');
      const scale = run.pixelScale ?? 1;
      const dropped = x[2] === 'DROP';
      const ra = dropped ? null : num(cols[2]);
      const dec = dropped ? null : num(cols[3]);
      run.frames.push({
        t: Number(x[1]),
        ra: ra === null ? null : ra * scale,
        dec: dec === null ? null : dec * scale,
        dropped,
        settling,
      });
    }
  }
  return runs;
}

export interface GuideStats {
  frames: number;
  dropped: number;
  /** The frames the RMS is over: guided, star found, not settling. */
  counted: number;
  /** RMS of the offsets over the frames that count (guided, not settling), in arc-seconds. Null with fewer than 10. */
  rmsRa: number | null;
  rmsDec: number | null;
  rmsTotal: number | null;
  peakRa: number | null;
  peakDec: number | null;
}

function rms(v: number[]): number {
  const mean = v.reduce((s, a) => s + a, 0) / v.length;
  return Math.sqrt(v.reduce((s, a) => s + (a - mean) ** 2, 0) / v.length);
}

export function guideStats(run: GuideRun): GuideStats {
  const counted = run.frames.filter(f => !f.dropped && !f.settling && f.ra !== null && f.dec !== null);
  const enough = counted.length >= 10;
  const ra = counted.map(f => f.ra as number);
  const dec = counted.map(f => f.dec as number);
  const rmsRa = enough ? rms(ra) : null;
  const rmsDec = enough ? rms(dec) : null;
  return {
    frames: run.frames.length,
    dropped: run.frames.filter(f => f.dropped).length,
    counted: counted.length,
    rmsRa,
    rmsDec,
    rmsTotal: rmsRa !== null && rmsDec !== null ? Math.hypot(rmsRa, rmsDec) : null,
    peakRa: enough ? Math.max(...ra.map(Math.abs)) : null,
    peakDec: enough ? Math.max(...dec.map(Math.abs)) : null,
  };
}

/** At most `max` frames for a chart, evenly picked; a dropped frame is always kept, since it is what a reader looks for. */
export function sampleFrames(frames: GuideFrame[], max = 400): GuideFrame[] {
  if (frames.length <= max) return frames;
  const step = frames.length / max;
  const out: GuideFrame[] = [];
  let next = 0;
  frames.forEach((f, i) => {
    if (i >= next || f.dropped) {
      out.push(f);
      if (i >= next) next += step;
    }
  });
  return out;
}

/** The observing night a local wall-clock time belongs to: the evening's date, so 02:10 on Dec 2 is the night of Dec 1. */
export function nightOfLocal(local: string): string {
  const [y, m, d] = local.slice(0, 10).split('-').map(Number);
  if (Number(local.slice(11, 13)) >= 12) return local.slice(0, 10);
  // Calendar arithmetic on the wall-clock date itself; no instant is involved.
  const prev = new Date(Date.UTC(y, m - 1, d - 1));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${prev.getUTCFullYear()}-${pad(prev.getUTCMonth() + 1)}-${pad(prev.getUTCDate())}`;
}
