/**
 * The background queue that measures a night's frames after someone opens it, so a list fills in without a
 * button and without a request per frame. It lives in memory and is cheap to refill: asking again for a night
 * skips what is stored or already waiting, so a restart loses nothing but a few seconds.
 *
 * Frames are taken one at a time, which is also what the worker does, so a large library never starves the rest
 * of the server and a second admin opening the same night adds nothing.
 */
import { FrameFileError, measureLibraryFile } from './service.js';
import { currentLibraryWork } from '../libraryBusy.js';
import { clearFrameFailure, failuresFor, recordFrameFailure } from './failures.js';
import { log } from '../logger.js';

const waiting: string[] = [];
const queued = new Set<string>();
/** Whether a frame is waiting in this queue right now. */
export function isQueued(relPath: string): boolean {
  return queued.has(relPath) || relPath === inflight;
}

/** Frames asked for again on purpose: measured even when a stored measurement exists. */
const forced = new Set<string>();
let running = false;
let inflight: string | null = null;

async function drain(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (waiting.length > 0) {
      // The queue is what a person asked for, so it is the one consumer that must not outlive its
      // welcome: an import or a purge starting after the click would otherwise run beside it. The rest
      // stay queued and are picked up by the re-arm below.
      if (currentLibraryWork() !== null) {
        setTimeout(() => void drain(), 30_000).unref();
        return;
      }
      const path = waiting.shift() as string;
      queued.delete(path);
      inflight = path;
      try {
        await measureLibraryFile(path, forced.delete(path), { solve: true });
        // A frame that reads now is no longer a failure: otherwise the list would keep saying it could
        // not be read long after it was.
        clearFrameFailure(path);
      } catch (err) {
        // Only a frame the decoder could not read is a failure worth counting. A path that is not a
        // library file, or that went missing, is not the decoder's problem and must not burn an
        // attempt or leave a row nothing can cascade.
        const message = err instanceof FrameFileError || err instanceof Error ? err.message : String(err);
        if (!(err instanceof FrameFileError) || err.code === 'UNREADABLE') recordFrameFailure(path, message);
      }
      inflight = null;
    }
  } catch (err) {
    log.warn({ err }, '[frame-analysis] queue stopped');
  } finally {
    inflight = null;
    running = false;
  }
}


/** Add frames to the queue; those already waiting or running are left where they are. Returns how many were added. */
export function enqueueFrames(paths: string[], force = false): number {
  let added = 0;
  for (const p of paths) {
    if (queued.has(p) || p === inflight) continue;
    queued.add(p);
    waiting.push(p);
    if (force) forced.add(p);
    added++;
  }
  if (added > 0) void drain();
  return added;
}

export interface QueueState {
  /** Frames of the given set that are waiting or being measured right now. */
  pending: number;
  /** Frames of the given set that could not be read, with the reason. */
  failures: Record<string, string>;
}

export function queueStateFor(paths: string[]): QueueState {
  let pending = 0;
  for (const p of paths) if (queued.has(p) || p === inflight) pending++;
  const failures: Record<string, string> = {};
  for (const [path, failure] of failuresFor(paths)) failures[path] = failure.message;
  return { pending, failures };
}
