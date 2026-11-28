/**
 * A native stop can outlive the request that asked for it. The page's Stop gives up waiting after a few seconds, and the stop's own
 * commands keep going; a start that lands in that window must not send its view yet, or the stop's last `iscope_stop_view` arrives
 * after the new `iscope_start_view` and cancels it. That is how the page came to say "Stacking" over an idle telescope.
 *
 * Keyed by telescope, so one telescope's stop never delays another's.
 */
const stops = new Map<string, Promise<unknown>>();

/** Registers a stop while it is in flight and clears it when it settles. */
export function trackNativeStop<T>(id: string, work: Promise<T>): Promise<T> {
  stops.set(id, work);
  const clear = (): void => { if (stops.get(id) === work) stops.delete(id); };
  void work.then(clear, clear);
  return work;
}

/** The stop still on the wire for this telescope, or null. */
export function nativeStopInFlight(id: string): Promise<unknown> | null {
  return stops.get(id) ?? null;
}

/** For tests. */
export function resetNativeStops(): void {
  stops.clear();
}
