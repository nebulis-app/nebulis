/**
 * Web performance measurements reported by the browser (src/lib/webVitals.ts).
 *
 * Everything in the web performance audit is lab data: a
 * synthetic run on one machine. LCP and CLS can be estimated that way, but INP
 * cannot, and no lab run can say what a phone on a telescope's Wi-Fi actually
 * experiences. These rows are the field data, one per metric per page view.
 *
 * Not a log: the sample holds no identifier, no user agent, no query string and
 * no free text. The path is a route (`/object/M31`), trimmed to 120 characters,
 * and numbers only after that. A report is dropped silently by the client when
 * nobody is signed in, so there is no anonymous traffic to explain.
 *
 * Kept for 90 days. `pruneClientMetrics` runs at most once an hour, from the
 * write path, so nothing has to be scheduled for it.
 */
import { z } from 'zod';
import db from './db.js';

export const CLIENT_METRIC_NAMES = ['LCP', 'INP', 'CLS', 'FCP', 'TTFB'] as const;
export const CLIENT_METRIC_RATINGS = ['good', 'needs-improvement', 'poor'] as const;

/**
 * A page view's metrics. Values are milliseconds except CLS, which is a small
 * unitless score; the cap is well above any real millisecond metric and is only
 * there so a broken client cannot write an absurd number.
 */
export const ClientMetricBodySchema = z.object({
  path: z.string().min(1).max(120),
  metrics: z.array(z.object({
    name: z.enum(CLIENT_METRIC_NAMES),
    value: z.number().finite().min(0).max(600_000),
    rating: z.enum(CLIENT_METRIC_RATINGS),
  })).min(1).max(10),
});
export type ClientMetricBody = z.infer<typeof ClientMetricBodySchema>;

export interface ClientMetricSummary {
  days: number;
  /** Distinct page views behind the numbers. */
  pageViews: number;
  metrics: Array<{
    name: (typeof CLIENT_METRIC_NAMES)[number];
    /** 75th percentile, the same cut the Core Web Vitals field data uses. */
    p75: number;
    /** Share of samples rated good, 0 to 1. */
    goodShare: number;
    samples: number;
  }>;
}

export const ClientMetricSummarySchema = z.object({
  days: z.number().int().min(1).max(90),
  pageViews: z.number().int().min(0),
  metrics: z.array(z.object({
    name: z.enum(CLIENT_METRIC_NAMES),
    p75: z.number(),
    goodShare: z.number(),
    samples: z.number().int().min(0),
  })),
}) satisfies z.ZodType<ClientMetricSummary>;

const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
/** Above this the summary is a sampling of history, not every row. Personal installs never reach it. */
const SUMMARY_ROW_CAP = 100_000;

let lastPruneAt = 0;

/** Stores one page view. Returns the number of metric rows written. */
export function recordClientMetrics(body: ClientMetricBody, now = new Date()): number {
  const receivedAt = now.toISOString();
  const insert = db.prepare(
    'INSERT INTO clientMetrics (receivedAt, path, name, value, rating) VALUES (?, ?, ?, ?, ?)',
  );
  const write = db.transaction((metrics: ClientMetricBody['metrics']) => {
    for (const m of metrics) insert.run(receivedAt, body.path, m.name, m.value, m.rating);
  });
  write(body.metrics);
  pruneClientMetrics(now.getTime());
  return body.metrics.length;
}

/** Drops samples older than the retention window. At most once an hour unless forced. */
export function pruneClientMetrics(nowMs = Date.now(), force = false): number {
  if (!force && nowMs - lastPruneAt < PRUNE_INTERVAL_MS) return 0;
  lastPruneAt = nowMs;
  const cutoff = new Date(nowMs - RETENTION_MS).toISOString();
  return db.prepare('DELETE FROM clientMetrics WHERE receivedAt < ?').run(cutoff).changes;
}

/** Nearest-rank percentile, so a small sample still answers with a real observed value. */
function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index];
}

export function summarizeClientMetrics(days: number, nowMs = Date.now()): ClientMetricSummary {
  const since = new Date(nowMs - days * 24 * 60 * 60 * 1000).toISOString();
  const rows = db.prepare<[string], { name: string; value: number; rating: string }>(
    `SELECT name, value, rating FROM clientMetrics
      WHERE receivedAt >= ?
      ORDER BY name, value
      LIMIT ${SUMMARY_ROW_CAP}`,
  ).all(since);
  const pageViews = db.prepare<[string], { n: number }>(
    'SELECT COUNT(DISTINCT receivedAt) AS n FROM clientMetrics WHERE receivedAt >= ?',
  ).get(since)?.n ?? 0;

  const byName = new Map<string, { value: number; rating: string }[]>();
  for (const row of rows) {
    const list = byName.get(row.name);
    if (list) list.push(row);
    else byName.set(row.name, [row]);
  }

  const metrics: ClientMetricSummary['metrics'] = [];
  for (const name of CLIENT_METRIC_NAMES) {
    const samples = byName.get(name);
    if (!samples?.length) continue;
    const sorted = samples.map(s => s.value).sort((a, b) => a - b);
    const good = samples.filter(s => s.rating === 'good').length;
    metrics.push({
      name,
      p75: percentile(sorted, 0.75),
      goodShare: good / samples.length,
      samples: samples.length,
    });
  }

  return { days, pageViews, metrics };
}
