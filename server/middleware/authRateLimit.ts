/**
 * Failed sign-in attempts per source IP, shared by the password routes and the single sign-on callback.
 */
import type { Request, Response, NextFunction } from 'express';
import { logEvent } from '../lib/systemLog.js';

// ─── Lightweight in-memory rate limiter for auth endpoints ──────────────────
// Limits failed attempts per source IP. Acceptable for a single-process LAN
// server; not suitable behind a load balancer (state isn't shared).
interface RateLimitBucket { failures: number; firstFailureAt: number; blockedUntil: number }
const rateBuckets = new Map<string, RateLimitBucket>();
const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FAILURES = 10;                // per window, per IP
const LOCKOUT_MS = 15 * 60 * 1000;     // block duration after exceeding
const MAX_BUCKETS = 10_000;             // hard cap — evicts oldest on overflow

export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

export function authRateLimit(req: Request, res: Response, next: NextFunction): void {
  const ip = clientIp(req);
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (bucket) {
    if (bucket.blockedUntil > now) {
      res.setHeader('Retry-After', Math.ceil((bucket.blockedUntil - now) / 1000));
      res.apiError(429, 'RATE_LIMITED', 'Too many attempts. Please wait a few minutes and try again.');
      return;
    }
    // Reset window if expired
    if (now - bucket.firstFailureAt > RATE_WINDOW_MS) {
      rateBuckets.delete(ip);
    }
  }
  next();
}

export function noteAuthFailure(req: Request): void {
  const ip = clientIp(req);
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.firstFailureAt > RATE_WINDOW_MS) {
    if (rateBuckets.size >= MAX_BUCKETS) {
      const oldest = rateBuckets.keys().next();
      if (!oldest.done) rateBuckets.delete(oldest.value);
    }
    rateBuckets.set(ip, { failures: 1, firstFailureAt: now, blockedUntil: 0 });
    return;
  }
  bucket.failures++;
  if (bucket.failures >= MAX_FAILURES && bucket.blockedUntil <= now) {
    bucket.blockedUntil = now + LOCKOUT_MS;
    logEvent({
      category: 'auth',
      event: 'rate_limited',
      level: 'warning',
      message: `Blocked further sign-in attempts from ${ip} after ${bucket.failures} failures.`,
      ip,
      metadata: { failures: bucket.failures, lockoutMs: LOCKOUT_MS },
    });
  }
}

// A successful sign-in deliberately does NOT clear the bucket: anyone holding one valid account (a family member's
// viewer login) could otherwise reset the counter between nine guesses at the admin password, forever. Failures age
// out with the window instead.

// Periodic GC so the map doesn't grow unbounded.
setInterval(() => {
  const now = Date.now();
  for (const [ip, b] of rateBuckets) {
    if (b.blockedUntil < now && now - b.firstFailureAt > RATE_WINDOW_MS) {
      rateBuckets.delete(ip);
    }
  }
}, 5 * 60 * 1000).unref?.();

/** Forgets every bucket. For tests, which send many deliberate failures from one address. */
export function clearAuthRateLimits(): void {
  rateBuckets.clear();
}
