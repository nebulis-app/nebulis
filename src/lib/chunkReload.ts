/**
 * Recovering from a stale build.
 *
 * Route chunks are content-hashed and cached immutably, which is correct: the
 * bytes behind a given filename never change. The failure mode is a tab that
 * still holds an `index.html` from an older build. When it lazily requests a
 * route chunk it asks for a hash the server no longer has. Before this module
 * existed the server's SPA fallback answered that request with `index.html`, so
 * the browser tried to run HTML as a module and surfaced the opaque
 * "Importing a module script failed" instead of a clean 404.
 *
 * Two halves fix it:
 *  - `server/index.ts` no longer serves `index.html` for a missing asset (it
 *    404s), and marks `index.html` no-cache so a new build is picked up.
 *  - This module reloads the page once when a route import fails, which fetches
 *    the current `index.html` and the matching chunk hashes.
 *
 * A page file also fails to load when the server or the network is gone, and a
 * reload then would swap the app for the browser's own error page. So the server
 * is asked first. The reload is rate-limited so a genuinely broken deploy lands
 * on the error boundary instead of reloading forever.
 */
import { lazy, type LazyExoticComponent } from 'react';

const RELOAD_STAMP_KEY = 'nebulis-stale-chunk-reload';
const RELOAD_COOLDOWN_MS = 60_000;

const SERVER_CHECK_TIMEOUT_MS = 5_000;

/** A lazily loaded page file that could not be fetched or run. */
export class PageFileError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = 'PageFileError';
  }
}

/** Whether the server can hand out the app right now. A proxy's 502 counts as no. */
export async function serverAnswers(): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERVER_CHECK_TIMEOUT_MS);
  try {
    const response = await fetch('/', { method: 'HEAD', cache: 'no-store', signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function reloadIfServerAnswers(): Promise<void> {
  let lastReload = 0;
  try {
    lastReload = Number(sessionStorage.getItem(RELOAD_STAMP_KEY)) || 0;
  } catch {
    // Without sessionStorage an untracked reload could loop on a broken deploy,
    // so leave recovery to the error boundary's manual reload button.
    return;
  }
  if (Date.now() - lastReload < RELOAD_COOLDOWN_MS) return;
  if (!(await serverAnswers())) return;
  try {
    sessionStorage.setItem(RELOAD_STAMP_KEY, String(Date.now()));
  } catch {
    return;
  }
  window.location.reload();
}

let pendingReload: Promise<void> | null = null;

/**
 * Reload once to pick up a newer build. Does nothing while the server does not
 * answer, or when a reload has already happened inside the cooldown window, so a
 * missing chunk that survives the reload is reported rather than retried in a
 * loop.
 */
export function reloadOnceForStaleChunk(): Promise<void> {
  // One failed import is reported twice (preload event and lazyRoute).
  pendingReload ??= reloadIfServerAnswers().finally(() => { pendingReload = null; });
  return pendingReload;
}

/**
 * Vite dispatches this when a module preload or a wrapped dynamic import fails.
 * The event must not be cancelled: Vite would then resolve the import with
 * `undefined`, and the page would crash on reading it instead of failing.
 */
export function installPreloadErrorHandler(): void {
  window.addEventListener('vite:preloadError', () => { void reloadOnceForStaleChunk(); });
}

/** What React's `lazy` accepts, derived so this file does not restate the `any` in React's own signature. */
type LazyLoadable = Awaited<ReturnType<Parameters<typeof lazy>[0]>>['default'];

/**
 * `lazy`, with a failed import treated as a possible stale build. The failure is
 * rethrown as a PageFileError, so the error boundaries know that only a browser
 * reload can recover: React keeps a failed lazy load for good.
 *
 * Generic over the component, so a lazily loaded dialog stays type checked.
 */
export function lazyRoute<T extends LazyLoadable>(factory: () => Promise<{ default: T }>): LazyExoticComponent<T> {
  return lazy(() =>
    factory().catch((error: unknown) => {
      void reloadOnceForStaleChunk();
      throw new PageFileError(error);
    }),
  );
}
