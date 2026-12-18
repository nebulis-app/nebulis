import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { BASE } from '../lib/api/client';

/**
 * The Control page's live stream (`GET /telescopes/:id/control/stream`, see server/lib/seestar/controlStream.ts): one Server-Sent Events
 * connection that carries what the page used to poll, sent when it changes. Each event is written into the cache of the query it replaces,
 * so the components that read those queries are unchanged. While the stream is up, those queries poll only as a safety net
 * (`STREAM_SAFETY_POLL_MS`); when it drops, they go back to their own intervals by themselves.
 */

/** How often a streamed query still asks, as a net under the stream. */
export const STREAM_SAFETY_POLL_MS = 60_000;

/** The query each event replaces. The keys are the ones the polling components already use. */
const KEYS: Record<string, (id: string) => readonly unknown[]> = {
  status: id => ['seestar-status', id],
  native: id => ['seestar-native-imaging', id],
  live: id => ['live-stack-status', id],
  guard: id => ['seestar-focus-guard', id],
  dew: id => ['seestar-dew-heater', id],
  telemetry: id => ['seestar-telemetry', id],
};

const open = new Set<string>();
const listeners = new Set<() => void>();
const setOpen = (id: string, on: boolean): void => {
  if (open.has(id) === on) return;
  if (on) open.add(id); else open.delete(id);
  listeners.forEach(listener => listener());
};
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Whether the stream for this telescope is delivering. False before it opens and while it is down, so polling carries on. */
export function useStreamLive(id: string): boolean {
  return useSyncExternalStore(subscribe, () => open.has(id), () => false);
}

/** Writes one event into the query cache. Exported for the test. */
export function applyStreamEvent(queryClient: QueryClient, id: string, event: string, data: unknown): boolean {
  const key = KEYS[event]?.(id);
  if (!key) return false;
  queryClient.setQueryData(key, data);
  return true;
}

/** Delays before reopening a stream the browser gave up on (an HTTP error closes an EventSource for good): 3 s, 10 s, 30 s, then every minute. */
export const STREAM_RETRY_MS = [3_000, 10_000, 30_000, 60_000] as const;
/** How long the page may stay hidden before the stream is closed. A hidden tab's stream would keep the telescope sending pictures. */
export const STREAM_HIDDEN_CLOSE_MS = 60_000;

/**
 * Opens the stream while `enabled` and keeps it for as long as the page is. EventSource reconnects by itself after a network drop; when
 * the browser closes it instead (a 502 while the server restarts, a 401), it is reopened after a backoff. It is closed once the page has
 * been hidden for a minute and reopened when the page shows again, as the polling already stops in a hidden tab.
 */
export function useControlStream(id: string, enabled: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return;
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let disposed = false;

    const close = (): void => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = undefined;
      source?.close();
      source = null;
      setOpen(id, false);
    };

    const connect = (): void => {
      if (disposed || source) return;
      const next = new EventSource(`${BASE}/telescopes/${encodeURIComponent(id)}/control/stream`, { withCredentials: true });
      source = next;
      Object.keys(KEYS).forEach(event => {
        next.addEventListener(event, ((message: MessageEvent<string>): void => {
          let data: unknown;
          try { data = JSON.parse(message.data); } catch { return; }
          // The first event is what says the stream is delivering, not the connection opening: a proxy that buffers it would open and say nothing.
          failures = 0;
          setOpen(id, true);
          applyStreamEvent(queryClient, id, event, data);
        }) as EventListener);
      });
      // A drop puts polling back until the next event arrives. If the browser has closed the stream for good, open a new one after a backoff.
      next.onerror = () => {
        setOpen(id, false);
        if (next.readyState !== EventSource.CLOSED || disposed) return;
        source = null;
        const delay = STREAM_RETRY_MS[Math.min(failures, STREAM_RETRY_MS.length - 1)];
        failures += 1;
        retryTimer = setTimeout(() => { retryTimer = undefined; if (!document.hidden) connect(); }, delay);
      };
    };

    const onVisibility = (): void => {
      if (document.hidden) {
        hiddenTimer = setTimeout(close, STREAM_HIDDEN_CLOSE_MS);
      } else {
        if (hiddenTimer) clearTimeout(hiddenTimer);
        hiddenTimer = undefined;
        if (!source) { failures = 0; connect(); }
      }
    };

    document.addEventListener('visibilitychange', onVisibility);
    connect();
    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (hiddenTimer) clearTimeout(hiddenTimer);
      close();
    };
  }, [id, enabled, queryClient]);
}
