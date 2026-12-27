/** Starts an outside program for the image editor, and ends it when nobody wants its result any more. */
import { execFile, type ExecFileOptions } from 'child_process';

export interface ToolRun { error: Error | null; stderr: string }

/** Resolves when the program ends, however it ends. `signal` ends it, with what it started: on Windows a packed program runs in a child of its own. */
export function runTool(program: string, args: string[], options: ExecFileOptions, signal?: AbortSignal): Promise<ToolRun> {
  return new Promise(resolve => {
    if (signal?.aborted) { resolve({ error: new Error('Stopped'), stderr: '' }); return; }
    const stop = (): void => {
      if (process.platform === 'win32' && child.pid) execFile('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => {});
      else child.kill();
    };
    const child = execFile(program, args, { ...options, maxBuffer: 16 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (error, _stdout, stderr) => {
      signal?.removeEventListener('abort', stop);
      resolve({ error, stderr: String(stderr) });
    });
    signal?.addEventListener('abort', stop, { once: true });
  });
}
