/**
 * Runs one of the telescope's own jobs over the control channel (port 4700) and waits for it to finish.
 *
 * A job is started with a request, which the scope answers at once with "accepted" (code 0). The real outcome comes later, as an
 * unsolicited event on the same socket: `{Event: "ScopeGoto", state: "working" ... "complete" | "fail" | "cancel"}`. The event is named for
 * the job, so each job below names the one that ends it. Some jobs are tied to the connection that started them, so the link is held
 * (pinged) for as long as the job runs.
 */
import type { ScopeEvent, ScopeLink } from '../scopeLink.js';

/** How a job ended. `timeout` and `closed` are ours: the scope never sent a final event, or the connection dropped under it. */
export type OperationState = 'complete' | 'fail' | 'cancel' | 'timeout' | 'closed';

export interface OperationResult {
  state: OperationState;
  /** The scope's message for a failure. */
  error: string | null;
  /** The scope's code for a failure, such as 279 when autofocus finds no star. */
  code: number | null;
  /** The final event, with whatever fields that job reports. */
  event: ScopeEvent | null;
}

export interface OperationSpec {
  /** Sends the request that starts the job. A refusal (a non-zero code) throws from here, before any waiting. */
  start: () => Promise<unknown>;
  /** The event that ends the job. */
  terminal: string;
  /** Called with every event of these names (the terminal one included), for progress. */
  watch?: ReadonlySet<string>;
  onProgress?: (event: ScopeEvent) => void;
  timeoutMs: number;
  /**
   * Best effort stop when the job never reports an end or the connection drops. Without it a timed-out go to leaves the telescope
   * moving while the page says it failed.
   */
  cleanup?: () => Promise<unknown>;
}

const FINAL_STATES = new Set(['complete', 'fail', 'cancel']);

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export async function runOperation(link: ScopeLink, spec: OperationSpec): Promise<OperationResult> {
  const release = link.hold();
  let finish: (result: OperationResult) => void = () => undefined;
  const done = new Promise<OperationResult>(resolve => { finish = resolve; });

  // Listening starts before the request goes out, so a job that finishes at once cannot be missed.
  const onEvent = (event: ScopeEvent): void => {
    if (spec.watch?.has(event.Event) && spec.onProgress) spec.onProgress(event);
    if (event.Event !== spec.terminal) return;
    const state = typeof event.state === 'string' ? event.state : '';
    if (!FINAL_STATES.has(state)) return;
    finish({ state: state as OperationState, error: text(event.error), code: number(event.code), event });
  };
  const onClosed = (): void => finish({ state: 'closed', error: null, code: null, event: null });
  const timer = setTimeout(() => finish({ state: 'timeout', error: null, code: null, event: null }), spec.timeoutMs);
  timer.unref();

  link.on('event', onEvent);
  link.on('closed', onClosed);
  try {
    await spec.start();
    const result = await done;
    if ((result.state === 'timeout' || result.state === 'closed') && spec.cleanup) {
      await spec.cleanup().catch(() => undefined);
    }
    return result;
  } finally {
    clearTimeout(timer);
    link.off('event', onEvent);
    link.off('closed', onClosed);
    release();
  }
}
