/**
 * The telescope's own dark-library build. The firmware command (`start_create_dark`) is UNVERIFIED on hardware, and it does not report
 * a percentage we can trust, so this keeps only what is certain: it is running until stopped or until it has clearly overrun. Every
 * telescope command that would pull the mount or camera out from under it is refused while it runs.
 */
import type { ScopeLink } from '../scopeLink.js';
import { ControlError } from '../controlTypes.js';
import { startDarkLibrary, stopDarkLibrary } from './commands.js';

/** A build that has run this long is not making progress; say so rather than showing a spinner forever. */
const MAX_MS = 30 * 60_000;

export interface DarkLibraryState {
  running: boolean;
  startedAt: string | null;
  message: string | null;
}

interface Job { startedAt: number; running: boolean; message: string | null }
const jobs = new Map<string, Job>();

export function darkLibraryState(id: string, now: number = Date.now()): DarkLibraryState {
  const job = jobs.get(id);
  if (!job) return { running: false, startedAt: null, message: null };
  if (job.running && now - job.startedAt > MAX_MS) {
    job.running = false;
    job.message = 'The dark library has been running for over 30 minutes. Check the telescope, then stop it.';
  }
  return { running: job.running, startedAt: new Date(job.startedAt).toISOString(), message: job.message };
}

export const darkLibraryRunning = (id: string): boolean => darkLibraryState(id).running;

export async function startDarkLibraryJob(id: string, link: ScopeLink): Promise<DarkLibraryState> {
  if (darkLibraryRunning(id)) throw new ControlError(409, 'DARK_LIBRARY_RUNNING', 'The telescope is already building its dark library.');
  await startDarkLibrary(link);
  jobs.set(id, { startedAt: Date.now(), running: true, message: null });
  return darkLibraryState(id);
}

export async function stopDarkLibraryJob(id: string, link: ScopeLink): Promise<DarkLibraryState> {
  await stopDarkLibrary(link);
  const job = jobs.get(id);
  if (job) {
    job.running = false;
    job.message = 'Stopped.';
  }
  return darkLibraryState(id);
}

/** For tests. */
export function resetDarkLibrary(): void { jobs.clear(); }
