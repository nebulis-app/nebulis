/**
 * Says so when the server freezes. Node runs the server's code on one thread, so a synchronous
 * call that waits (a slow network share, a long loop) holds up every request until it returns.
 * A timer that fires late is the sign of it.
 *
 * Written at debug level, so it lands in a debug logging capture only: a sleeping Mac makes the timer late too, and
 * those lines in the normal log read as faults.
 *
 * Every tick's lateness is also kept in one-minute windows (the last quarter hour), and the admin's
 * `GET /health/details` reports them. The slowest tick matters as much as the 99th percentile: one 7 second freeze is a
 * single late tick, so it barely moves the p99.
 */
import { createHistogram, type RecordableHistogram } from 'perf_hooks';
import { log } from './logger.js';

export interface EventLoopMonitorOptions {
  intervalMs?: number;
  /** How late the timer must be before it counts as a freeze. */
  thresholdMs?: number;
  onStall?: (stalledMs: number) => void;
  /** Where each tick's lateness is kept. The server's own by default; a test passes its own. */
  stats?: LoopStats;
}

export const LOOP_WINDOW_MS = 60_000;
export const LOOP_WINDOWS_KEPT = 15;

/** One closed minute: how late the timer ran, in milliseconds. */
export interface LoopWindow {
  /** When the window closed (ms since epoch). */
  endedAt: number;
  ticks: number;
  p99Ms: number;
  maxMs: number;
}

export interface EventLoopReport {
  windowSeconds: number;
  /** The last window that closed, or null in the first minute after boot. */
  lastWindow: LoopWindow | null;
  /** The worst p99 and the slowest tick across the kept windows and the one still open. */
  worstP99Ms: number;
  worstMaxMs: number;
  windowsKept: number;
}

export interface LoopStats {
  record(lateMs: number, nowMs?: number): void;
  report(): EventLoopReport;
}

const roundMs = (ms: number): number => Math.round(ms * 10) / 10;

export function createLoopStats({ windowMs = LOOP_WINDOW_MS, keep = LOOP_WINDOWS_KEPT }: { windowMs?: number; keep?: number } = {}): LoopStats {
  const closed: LoopWindow[] = [];
  let histogram: RecordableHistogram = createHistogram();
  let maxMs = 0;
  let ticks = 0;
  let openedAt: number | null = null;

  const closeWindow = (endedAt: number) => {
    closed.push({ endedAt, ticks, p99Ms: ticks ? roundMs(histogram.percentile(99) / 1e6) : 0, maxMs: roundMs(maxMs) });
    if (closed.length > keep) closed.shift();
    histogram = createHistogram();
    maxMs = 0;
    ticks = 0;
  };

  return {
    record(lateMs, nowMs = Date.now()) {
      openedAt ??= nowMs;
      if (nowMs - openedAt >= windowMs) { closeWindow(nowMs); openedAt = nowMs; }
      // A histogram cannot hold 0, so an on-time tick is recorded as 1 ns.
      histogram.record(Math.max(1, Math.round(lateMs * 1e6)));
      maxMs = Math.max(maxMs, lateMs);
      ticks += 1;
    },
    report() {
      const openP99 = ticks ? roundMs(histogram.percentile(99) / 1e6) : 0;
      return {
        windowSeconds: Math.round(windowMs / 1000),
        lastWindow: closed.length ? closed[closed.length - 1] : null,
        worstP99Ms: Math.max(openP99, ...closed.map(w => w.p99Ms)),
        worstMaxMs: roundMs(Math.max(maxMs, ...closed.map(w => w.maxMs))),
        windowsKept: closed.length,
      };
    },
  };
}

/** The server's own record, read by `GET /health/details`. */
export const loopStats = createLoopStats();

/** A gap this long is the machine asleep, which is not the server's doing. It was 60 s, and hid a real freeze of
 *  about two minutes (the stacking export plan on a network library, 2026-11-26). */
const SLEEP_GAP_MS = 10 * 60_000;

/** Returns a function that stops the monitor. */
export function startEventLoopMonitor({
  intervalMs = 100,
  thresholdMs = 200,
  onStall = ms => log.debug({ stalledMs: ms }, '[event-loop] server was frozen for %d ms', ms),
  stats = loopStats,
}: EventLoopMonitorOptions = {}): () => void {
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const late = now - last - intervalMs;
    last = now;
    if (late >= SLEEP_GAP_MS) return; // the machine was asleep
    stats.record(Math.max(0, late));
    if (late >= thresholdMs) onStall(Math.round(late));
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
