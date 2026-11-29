/**
 * Whether Nebulis is connected to a telescope it drives over the scope's own channel. There is nothing to connect over that channel (it
 * opens when first used), so "connected" here is Nebulis's own state: Disconnect lets go of the telescope, and Connect picks it up again.
 * It is kept in memory, so a restart of the server reconnects.
 *
 * Disconnect does not stop what the telescope is doing. A run the scope is stacking carries on; Nebulis just stops reading it, stops
 * watching it and stops showing its picture, until Connect.
 */
import type { SeestarStatus } from '../controlTypes.js';

const disconnected = new Set<string>();

export const isNativeDisconnected = (id: string): boolean => disconnected.has(id);
export const markNativeDisconnected = (id: string): void => { disconnected.add(id); };
export const markNativeConnected = (id: string): void => { disconnected.delete(id); };

/** For tests. */
export function resetNativeConnections(): void {
  disconnected.clear();
}

/** The status of a telescope Nebulis has let go of: reachable (nothing asked it), but not connected, so the page offers Connect. */
export function disconnectedStatus(name: string | null, now: Date = new Date()): SeestarStatus {
  return { ...emptyStatus(name, now), reachable: true };
}

/** The status when the telescope's own channel could not be read: unreachable, with the reason. There is no second channel. */
export function unreachableStatus(name: string | null, error: string, now: Date = new Date()): SeestarStatus {
  return { ...emptyStatus(name, now), reachable: false, error };
}

function emptyStatus(name: string | null, now: Date): SeestarStatus {
  return {
    checkedAt: now.toISOString(),
    reachable: false,
    error: null,
    name,
    mount: { connected: false, tracking: null, slewing: null, atPark: null, atHome: null, ra: null, dec: null },
    camera: { connected: false, state: null, temperatureC: null, gain: null, fanSpeed: null, dewHeaterOn: null },
    focuser: { connected: false, position: null, isMoving: null },
    filterWheel: { connected: false, position: null, names: [] },
    limits: { camera: null, focuserMax: null, axisMaxRate: null, dewHeaterSupported: false },
  };
}
