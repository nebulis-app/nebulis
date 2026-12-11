/**
 * How an ASIAIR event reads on screen, shared by the night page's capture log and the Control page.
 */
import { formatNumber } from './formatLocale';
import { formatDuration } from './captureMetrics';
import type { CaptureEvent, CaptureEventType } from './api/captureLog';

/** The events worth a line on the timeline. Centering steps, guiding starts and stops and settling come by the dozen and
 *  say little on their own; the counts above and the guiding curve carry them. */
export const TIMELINE: ReadonlySet<CaptureEventType> = new Set<CaptureEventType>([
  'target', 'shooting', 'center_failed', 'autofocus', 'autofocus_failed', 'autofocus_cancelled', 'flip', 'flip_failed',
  'rotate', 'rotate_failed', 'guide_lost', 'guide_no_star', 'guide_calibrated', 'filter', 'home', 'run_end', 'shutdown',
]);

/** `c` reads keys under observationDetail.captureLog. */
export function eventLabel(e: CaptureEvent, c: (key: string, options?: Record<string, unknown>) => string): string {
  const d = e.data;
  const deg = (v: unknown) => (typeof v === 'number' ? formatNumber(v, { maximumFractionDigits: 1 }) : '?');
  switch (e.type) {
    case 'target': return c('event.target', { name: e.target ?? '' });
    case 'shooting': return c(d.frameType === 'flat' ? 'event.shootingFlats' : 'event.shooting', {
      count: d.count, exposure: typeof d.exposureSec === 'number' ? formatDuration(d.exposureSec) : '',
    });
    case 'autofocus': return c('event.autofocus', { position: d.position });
    case 'rotate': return c('event.rotate', { from: deg(d.fromDeg), to: deg(d.toDeg) });
    case 'rotate_failed': return c('event.rotate_failed', { reason: d.reason ?? '' });
    case 'center_failed': return c('event.center_failed', { reason: d.reason ?? '' });
    case 'filter': return c('event.filter', { from: d.from, to: d.to });
    case 'run_end': return c(`event.run_end_${typeof d.how === 'string' ? d.how : 'stopped'}`);
    default: return c(`event.${e.type}`);
  }
}
