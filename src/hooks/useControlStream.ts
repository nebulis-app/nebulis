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

/** Opens the stream while `enabled` and keeps it for as long as the page is. EventSource reconnects by itself after a drop. */
export function useControlStream(id: string, enabled: boolean): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return;
    const source = new EventSource(`${BASE}/telescopes/${encodeURIComponent(id)}/control/stream`, { withCredentials: true });
    const handlers = Object.keys(KEYS).map(event => {
      const handler = (message: MessageEvent<string>): void => {
        let data: unknown;
        try { data = JSON.parse(message.data); } catch { return; }
        // The first event is what says the stream is delivering, not the connection opening: a proxy that buffers it would open and say nothing.
        setOpen(id, true);
        applyStreamEvent(queryClient, id, event, data);
      };
      source.addEventListener(event, handler as EventListener);
      return { event, handler };
    });
    // A drop (the server restarted, a proxy closed it) puts polling back until the next event arrives.
    source.onerror = () => { setOpen(id, false); };
    return () => {
      handlers.forEach(({ event, handler }) => source.removeEventListener(event, handler as EventListener));
      source.close();
      setOpen(id, false);
    };
  }, [id, enabled, queryClient]);
}
