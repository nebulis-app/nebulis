/**
 * Field Core Web Vitals: one report per page view, sent when the page is hidden.
 *
 * The lab harness (`scripts/perf-audit.mjs`) can estimate LCP and CLS, but it
 * cannot measure INP at all, and no synthetic run says what a phone on a
 * telescope's Wi-Fi experiences. This is the other half: real numbers from real
 * sessions, read back from `GET /api/client-metrics/summary`.
 *
 * Signed in only. A signed-out page view has nobody to attribute a measurement
 * to, and the endpoint requires auth anyway.
 *
 * `web-vitals` is imported dynamically, after the first render, so it costs
 * nothing on the critical path. A failed import or a lost beacon is swallowed:
 * measurement must never be a reason a page looks broken.
 */
import { getAuthToken } from './api/client';

const ENDPOINT = '/api/client-metrics';
/** Long enough for a route with an id, short enough that the row stays a route. */
const MAX_PATH_LENGTH = 120;

export interface VitalsMetric {
  name: string;
  value: number;
  rating: string;
}

/**
 * The body the endpoint accepts, or null when there is nothing worth sending.
 * Trims the path and drops the query string: a share link's parameters are not
 * part of what the metric measures, and they are the one thing here that could
 * carry something personal.
 */
export function metricsBody(
  pathname: string,
  metrics: readonly VitalsMetric[],
): { path: string; metrics: VitalsMetric[] } | null {
  if (metrics.length === 0) return null;
  return {
    path: (pathname || '/').slice(0, MAX_PATH_LENGTH),
    metrics: metrics.map(m => ({ name: m.name, value: m.value, rating: m.rating })),
  };
}

export function shouldReportWebVitals(): boolean {
  return getAuthToken() !== null;
}

let started = false;

/** Starts reporting for this page view. Safe to call more than once. */
export function startWebVitals(): void {
  if (started) return;
  if (typeof window === 'undefined' || typeof PerformanceObserver === 'undefined') return;
  if (!shouldReportWebVitals()) return;
  started = true;

  const collected: VitalsMetric[] = [];
  let sent = false;

  const send = () => {
    if (sent) return;
    const body = metricsBody(window.location.pathname, collected);
    if (!body) return;
    sent = true;
    const json = JSON.stringify(body);
    // A beacon survives the tab going away, which is exactly when this fires.
    const queued = navigator.sendBeacon?.(ENDPOINT, new Blob([json], { type: 'application/json' }));
    if (queued) return;
    void fetch(ENDPOINT, {
      method: 'POST',
      body: json,
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
    }).catch(() => { /* a lost report is not a page error */ });
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') send();
  });
  window.addEventListener('pagehide', send);

  void import('web-vitals').then(({ onLCP, onINP, onCLS }) => {
    const record = (metric: { name: string; value: number; rating: string }) => {
      collected.push({ name: metric.name, value: metric.value, rating: metric.rating });
    };
    onLCP(record);
    onINP(record);
    onCLS(record);
  }).catch(() => { /* measurement is optional */ });
}
