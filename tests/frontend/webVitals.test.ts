// @vitest-environment jsdom
/**
 * The report body for field Core Web Vitals (src/lib/webVitals.ts).
 *
 * The wiring (a beacon on visibilitychange) is three lines and is not worth a
 * fake timer; what can go wrong quietly is the body: a query string leaking into
 * the stored path, an unbounded path, or a report sent when nobody is signed in
 * to attribute it to.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { metricsBody, shouldReportWebVitals } from '../../src/lib/webVitals';

const lcp = { name: 'LCP', value: 1234.5, rating: 'good' };

afterEach(() => {
  localStorage.removeItem('nebulis_auth_token');
});

describe('the vitals report', () => {
  it('sends the route and the metric, nothing else', () => {
    expect(metricsBody('/object/M31', [lcp])).toEqual({ path: '/object/M31', metrics: [lcp] });
  });

  it('has nothing to send when no metric has been recorded', () => {
    expect(metricsBody('/library', [])).toBeNull();
  });

  it('keeps the path bounded', () => {
    const long = `/${'a'.repeat(400)}`;
    expect(metricsBody(long, [lcp])?.path).toHaveLength(120);
  });

  it('falls back to the root for an empty path', () => {
    expect(metricsBody('', [lcp])?.path).toBe('/');
  });

  it('reports only for a signed-in browser', () => {
    expect(shouldReportWebVitals()).toBe(false);
    localStorage.setItem('nebulis_auth_token', 'cookie');
    expect(shouldReportWebVitals()).toBe(true);
  });
});
