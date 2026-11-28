/**
 * Says so when the server freezes. Node runs the server's code on one thread, so a synchronous
 * call that waits (a slow network share, a long loop) holds up every request until it returns.
 * A timer that fires late is the sign of it.
 *
 * Written at debug level, so it lands in a debug logging capture only: a sleeping Mac makes the timer late too, and
 * those lines in the normal log read as faults.
 */
import { log } from './logger.js';

export interface EventLoopMonitorOptions {
  intervalMs?: number;
  /** How late the timer must be before it counts as a freeze. */
  thresholdMs?: number;
  onStall?: (stalledMs: number) => void;
}

/** A gap this long is the machine asleep, which is not the server's doing. It was 60 s, and hid a real freeze of
 *  about two minutes (the stacking export plan on a network library, 2026-11-26). */
const SLEEP_GAP_MS = 10 * 60_000;

/** Returns a function that stops the monitor. */
export function startEventLoopMonitor({
  intervalMs = 100,
  thresholdMs = 200,
  onStall = ms => log.debug({ stalledMs: ms }, '[event-loop] server was frozen for %d ms', ms),
}: EventLoopMonitorOptions = {}): () => void {
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const late = now - last - intervalMs;
    last = now;
    if (late >= thresholdMs && late < SLEEP_GAP_MS) onStall(Math.round(late));
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
