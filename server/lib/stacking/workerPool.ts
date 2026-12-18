/** A fixed number of stacking workers and a queue of work for them. */
import { Worker } from 'worker_threads';
import type { WorkerMessage, WorkerReply, WorkerTasks } from './stackWorker.js';
import { StackingError } from './types.js';

interface Job { message: WorkerMessage; resolve(result: never): void; reject(err: Error): void }

export class WorkerPool {
  readonly size: number;
  private readonly workers: Worker[] = [];
  private readonly idle: Worker[] = [];
  private readonly running = new Map<Worker, Job>();
  private queue: Job[] = [];
  /** Why the pool no longer works: one lost worker means lost work, so the whole stack fails. */
  private broken: Error | null = null;

  constructor(size: number, workerFile: string) {
    this.size = size;
    // Run from source, the worker is TypeScript and needs the same loader the server has.
    const execArgv = workerFile.endsWith('.ts') ? ['--import', 'tsx'] : undefined;
    for (let i = 0; i < size; i++) {
      const w = new Worker(workerFile, { execArgv });
      w.on('message', (reply: WorkerReply) => { this.settle(w, reply); });
      w.on('error', err => { this.breakWith(new StackingError('internal', err instanceof Error ? err.message : String(err))); });
      w.on('exit', code => { this.breakWith(new StackingError('internal', `a stacking worker stopped (exit code ${code})`)); });
      this.workers.push(w);
      this.idle.push(w);
    }
  }

  /**
   * Runs one piece of work. When `signal` aborts while the work is still waiting its turn, it is taken off the queue and
   * rejected with the signal's reason; work a worker has already started runs to the end.
   */
  run<K extends keyof WorkerTasks>(kind: K, task: WorkerTasks[K]['task'], signal?: AbortSignal): Promise<WorkerTasks[K]['result']> {
    return new Promise((resolve, reject) => {
      if (this.broken) { reject(this.broken); return; }
      if (signal?.aborted) { reject(signal.reason); return; }
      const drop = (): void => {
        const at = this.queue.indexOf(job);
        if (at >= 0) { this.queue.splice(at, 1); reject(signal?.reason); }
      };
      const job: Job = {
        message: { kind, task } as WorkerMessage,
        resolve: result => { signal?.removeEventListener('abort', drop); resolve(result); },
        reject: err => { signal?.removeEventListener('abort', drop); reject(err); },
      };
      signal?.addEventListener('abort', drop, { once: true });
      this.queue.push(job);
      this.next();
    });
  }

  /**
   * Runs one piece of work per item, results in the items' order. Only as many as there are workers are handed out at once,
   * so a long list is not copied to the workers up front. The first failure stops the rest.
   */
  async map<T, R>(items: readonly T[], work: (item: T, index: number) => Promise<R>, done: (count: number) => void = () => undefined): Promise<R[]> {
    const results = new Array<R>(items.length);
    let at = 0, finished = 0, failed = false;
    const lane = async (): Promise<void> => {
      while (at < items.length && !failed) {
        const i = at++;
        try { results[i] = await work(items[i], i); } catch (err) { failed = true; throw err; }
        done(++finished);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.size, items.length) }, lane));
    return results;
  }

  /** Ends every worker at once. Work still going is rejected with `reason`. */
  async close(reason: Error = new StackingError('internal', 'the workers were closed')): Promise<void> {
    this.breakWith(reason);
    await Promise.all(this.workers.map(w => w.terminate()));
  }

  private next(): void {
    while (this.idle.length > 0 && this.queue.length > 0) {
      const w = this.idle.pop(), job = this.queue.shift();
      if (!w || !job) return;
      this.running.set(w, job);
      w.postMessage(job.message);
    }
  }

  private settle(w: Worker, reply: WorkerReply): void {
    const job = this.running.get(w);
    if (!job) return;
    this.running.delete(w);
    this.idle.push(w);
    if (reply.ok) job.resolve(reply.result as never);
    else job.reject(new StackingError(reply.code, reply.detail));
    this.next();
  }

  private breakWith(reason: Error): void {
    if (this.broken) return;
    this.broken = reason;
    const lost = [...this.running.values(), ...this.queue];
    this.running.clear();
    this.queue = [];
    for (const job of lost) job.reject(reason);
  }
}
