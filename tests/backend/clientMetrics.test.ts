/**
 * Field Core Web Vitals: storage, validation and the percentile summary
 * (server/lib/clientMetrics.ts, POST /api/client-metrics).
 *
 * These rows are the only field data the app has. The tests pin the two things
 * that make the summary readable: the 75th percentile is nearest-rank (a small
 * sample still answers with a value someone actually saw), and an old sample
 * falls out of the window instead of skewing it.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import db from '../../server/lib/db';
import {
  ClientMetricBodySchema,
  recordClientMetrics,
  summarizeClientMetrics,
  pruneClientMetrics,
} from '../../server/lib/clientMetrics';

const PREFIX = '/test-client-metrics/';
const NOW = new Date('2026-12-06T12:00:00Z').getTime();
const DAY = 24 * 60 * 60 * 1000;
const path = (name: string) => `${PREFIX}${name}`;

const metric = (name: 'LCP' | 'INP' | 'CLS', value: number, rating: 'good' | 'needs-improvement' | 'poor') =>
  ({ name, value, rating });

beforeEach(() => {
  db.prepare('DELETE FROM clientMetrics WHERE path LIKE ?').run(`${PREFIX}%`);
});

describe('the report body', () => {
  it('rejects what the endpoint cannot store', () => {
    expect(ClientMetricBodySchema.safeParse({ path: '', metrics: [metric('LCP', 1, 'good')] }).success).toBe(false);
    expect(ClientMetricBodySchema.safeParse({ path: '/ok', metrics: [] }).success).toBe(false);
    expect(ClientMetricBodySchema.safeParse({ path: '/ok', metrics: [{ name: 'FID', value: 1, rating: 'good' }] }).success).toBe(false);
    expect(ClientMetricBodySchema.safeParse({ path: '/ok', metrics: [metric('LCP', 900_000, 'good')] }).success).toBe(false);
    expect(ClientMetricBodySchema.safeParse({ path: '/ok', metrics: [metric('CLS', 0.0097, 'good')] }).success).toBe(true);
  });
});

describe('the summary', () => {
  it('reports the nearest-rank 75th percentile and the good share', () => {
    const values = [1000, 2000, 3000, 4000];
    const ratings = ['good', 'good', 'needs-improvement', 'poor'] as const;
    values.forEach((value, i) => {
      recordClientMetrics(
        { path: path('one'), metrics: [metric('LCP', value, ratings[i]), metric('INP', 100, 'good')] },
        new Date(NOW + i * 1000),
      );
    });

    const summary = summarizeClientMetrics(28, NOW + 10_000);
    const lcp = summary.metrics.find(m => m.name === 'LCP');
    expect(lcp?.p75).toBe(3000);
    expect(lcp?.goodShare).toBe(0.5);
    expect(lcp?.samples).toBe(4);
    expect(summary.pageViews).toBe(4);
  });

  it('leaves out samples older than the window', () => {
    recordClientMetrics({ path: path('old'), metrics: [metric('LCP', 9000, 'poor')] }, new Date(NOW - 40 * DAY));
    recordClientMetrics({ path: path('new'), metrics: [metric('LCP', 1000, 'good')] }, new Date(NOW));

    const recent = summarizeClientMetrics(28, NOW);
    expect(recent.metrics.find(m => m.name === 'LCP')).toMatchObject({ p75: 1000, samples: 1 });
  });

  it('answers with no metrics when nothing has been reported', () => {
    const summary = summarizeClientMetrics(28, NOW - 400 * DAY);
    expect(summary.metrics).toEqual([]);
    expect(summary.pageViews).toBe(0);
  });
});

describe('retention', () => {
  it('drops samples past the 90 days', () => {
    const old = new Date(NOW - 120 * DAY);
    recordClientMetrics({ path: path('ancient'), metrics: [metric('CLS', 0.4, 'poor')] }, old);
    const removed = pruneClientMetrics(NOW, true);
    expect(removed).toBeGreaterThanOrEqual(1);

    const summary = summarizeClientMetrics(365, NOW);
    expect(summary.metrics.find(m => m.name === 'CLS')).toBeUndefined();
  });
});
