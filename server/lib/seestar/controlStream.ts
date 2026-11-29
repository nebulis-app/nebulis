/**
 * One long-lived stream in place of about a dozen polls. A Control page used to ask for the telescope's status, telemetry, run, live
 * picture state, focus guard and dew heater each on its own timer (3 or 4 requests a second while imaging). This keeps one Server-Sent
 * Events response open and pushes each of those only when it has changed, so the page learns of a change within a second and a quiet
 * telescope costs nothing.
 *
 * It asks for nothing the pages did not already ask for: every source is something the server holds in memory or caches for a few
 * seconds (the telemetry snapshot has a 3 s cache shared by all pages), so a stream adds no traffic to the telescope. The sources have
 * their own intervals, and a message is sent only when its JSON differs from the last one sent on this stream.
 *
 * The loop is pure of Express and timers it does not own (`now` and `schedule` are injected), so the rules are tested without a socket.
 */

export interface StreamSource {
  /** The least time between two reads of this source, in ms. */
  everyMs: number;
  /** The value to send. A throw skips this read and leaves what the page already has; null sends nothing. */
  read: () => unknown | Promise<unknown>;
}

export interface StreamLoopDeps {
  sources: Record<string, StreamSource>;
  /** Writes one event to the client. */
  send: (event: string, data: unknown) => void;
  /** A comment line to keep a proxy from closing an idle connection. */
  heartbeat: () => void;
  now?: () => number;
}

/** How often the loop looks at its sources; each source also has its own interval. */
export const STREAM_TICK_MS = 500;
/** A comment goes out this often when nothing else has, since proxies close a connection that stays silent. */
export const STREAM_HEARTBEAT_MS = 15_000;

export class ControlStreamLoop {
  private readonly lastRead = new Map<string, number>();
  private readonly lastSent = new Map<string, string>();
  private lastWrite = 0;
  private readonly inFlight = new Set<string>();
  private closed = false;

  constructor(private readonly deps: StreamLoopDeps) {}

  private now(): number { return this.deps.now ? this.deps.now() : Date.now(); }

  /**
   * One pass over the sources that are due. Every due source is read at the same time and each has its own in-flight guard, so a slow
   * source (a telemetry read can take over a second while the scope stacks) never delays the others, and never piles up reads of itself.
   * The returned promise settles once the reads this pass started have.
   */
  async tick(): Promise<void> {
    if (this.closed) return;
    const now = this.now();
    const started: Promise<void>[] = [];
    for (const [name, source] of Object.entries(this.deps.sources)) {
      if (this.inFlight.has(name)) continue;
      if (now - (this.lastRead.get(name) ?? -Infinity) < source.everyMs) continue;
      this.lastRead.set(name, now);
      this.inFlight.add(name);
      started.push(this.readOne(name, source).finally(() => this.inFlight.delete(name)));
    }
    await Promise.all(started);
    if (!this.closed && this.now() - this.lastWrite >= STREAM_HEARTBEAT_MS) {
      this.deps.heartbeat();
      this.lastWrite = this.now();
    }
  }

  private async readOne(name: string, source: StreamSource): Promise<void> {
    let value: unknown;
    try { value = await source.read(); } catch { return; }
    if (value === null || value === undefined || this.closed) return;
    const json = JSON.stringify(value);
    if (this.lastSent.get(name) === json) return;
    this.lastSent.set(name, json);
    this.deps.send(name, value);
    this.lastWrite = this.now();
  }

  close(): void { this.closed = true; }
}
