import { ApiRequestError, libraryWorkText } from './api/client';
import { getImportStatus } from './api/library';

const RETRY_MS = 2000;
const MAX_STATUS_FAILURES = 5;

/** What is using the library, as a sentence, when that is why the server refused. Null for any other error. */
export function libraryInUse(err: unknown): string | null {
  if (!(err instanceof ApiRequestError)) return null;
  if (err.code === 'IMPORT_RUNNING') return libraryWorkText('import');
  if (err.code !== 'LIBRARY_BUSY') return null;
  return err.work ? libraryWorkText(err.work) : err.message;
}

export class WaitStoppedError extends Error {
  readonly reason: 'canceled' | 'lostConnection';
  constructor(reason: 'canceled' | 'lostConnection') {
    super(reason);
    this.reason = reason;
    this.name = 'WaitStoppedError';
  }
}

/**
 * Run `attempt`, and while the library is in use wait and run it again, until it goes through or the person closes the
 * dialog. There is no limit on the number of tries: an archive run can take an hour, and the person can see what they are
 * waiting for. Only an import shows in the import status, so for other work every pass is simply another try.
 */
export async function runWhenLibraryIsFree<T>(
  attempt: () => Promise<T>,
  { isCanceled, onWaiting }: { isCanceled: () => boolean; onWaiting: (work: string) => void },
): Promise<T> {
  for (;;) {
    if (isCanceled()) throw new WaitStoppedError('canceled');
    try {
      return await attempt();
    } catch (err) {
      const work = libraryInUse(err);
      if (work === null) throw err;
      onWaiting(work);
    }
    // One status call at a time, so a slow server is not sent a pile of them. An unreachable one ends the wait.
    let failures = 0;
    for (;;) {
      await new Promise(resolve => setTimeout(resolve, RETRY_MS));
      if (isCanceled()) throw new WaitStoppedError('canceled');
      try {
        if (!(await getImportStatus()).running) break;
        failures = 0;
      } catch {
        if (++failures >= MAX_STATUS_FAILURES) throw new WaitStoppedError('lostConnection');
      }
    }
  }
}
