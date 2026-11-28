/**
 * One controller at a time per telescope. A person's first command takes a short lease; another person's command is refused until it
 * expires (45 s after their last command) rather than both driving the mount. Read-only requests do not take it, so watchers and the
 * phone's library view are unaffected.
 *
 * In memory, per server process. A restart gives everyone a clean slate, which is what we want for a household app.
 */
interface Holder { userId: string; name: string; at: number }

const holders = new Map<string, Holder>();
/** A lease longer than a normal gap between commands, shorter than a coffee break. */
export const CONTROLLER_TTL_MS = 45_000;

/** The name of the other controller, or null when the telescope is free or already held by this user. */
export function otherController(telescopeId: string, userId: string, now = Date.now()): string | null {
  const holder = holders.get(telescopeId);
  if (!holder) return null;
  if (now - holder.at > CONTROLLER_TTL_MS) {
    holders.delete(telescopeId);
    return null;
  }
  return holder.userId === userId ? null : holder.name;
}

/** Take or refresh the lease. */
export function takeController(telescopeId: string, userId: string, name: string, now = Date.now()): void {
  holders.set(telescopeId, { userId, name, at: now });
}

/** Release it on Disconnect, so another person does not have to wait out the lease. */
export function releaseController(telescopeId: string): void {
  holders.delete(telescopeId);
}

/** For tests. */
export function resetControllers(): void {
  holders.clear();
}
