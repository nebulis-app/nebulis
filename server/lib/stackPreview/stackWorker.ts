/**
 * The worker thread that stacks a preview (jjmartres/nebulis#105), so minutes of pixel loops never stall the
 * server's main thread. A message lists the files; the worker answers with progress, then the stretched pixels.
 * Spawned by `service.ts`.
 */
import { parentPort } from 'worker_threads';
import { stackFrames } from './stack.js';
import { isRecord } from '../typeGuards.js';

if (parentPort) {
  const port = parentPort;
  port.on('message', (message: unknown) => {
    if (!isRecord(message) || !Array.isArray(message.paths) || typeof message.size !== 'number') return;
    const paths = message.paths.filter((p): p is string => typeof p === 'string');
    try {
      const r = stackFrames(paths, { size: message.size }, p => port.postMessage({ type: 'progress', ...p }));
      port.postMessage({ type: 'done', result: r }, [r.rgb.buffer as ArrayBuffer, ...r.planes.map(p => p.buffer as ArrayBuffer)]);
    } catch (err) {
      port.postMessage({ type: 'failed', message: err instanceof Error ? err.message : String(err) });
    }
  });
}
