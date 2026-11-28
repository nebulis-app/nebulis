import { describe, it, expect, afterEach, vi } from 'vitest';
import { startEventLoopMonitor } from '../../server/lib/eventLoopMonitor';
import { log } from '../../server/lib/logger';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const block = (ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { /* hold the thread */ } };

let stop: (() => void) | undefined;
afterEach(() => stop?.());

describe('startEventLoopMonitor', () => {
  it('reports how long the server was frozen', async () => {
    const stalls: number[] = [];
    stop = startEventLoopMonitor({ intervalMs: 20, thresholdMs: 200, onStall: ms => stalls.push(ms) });
    await sleep(60);
    block(400);
    await sleep(60);
    expect(stalls).toHaveLength(1);
    expect(stalls[0]).toBeGreaterThanOrEqual(300);
  });

  it('writes a freeze to debug logging only, never as a warning', async () => {
    const debug = vi.spyOn(log, 'debug');
    const warn = vi.spyOn(log, 'warn');
    stop = startEventLoopMonitor({ intervalMs: 20, thresholdMs: 200 });
    await sleep(60);
    block(400);
    await sleep(60);
    expect(debug).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('says nothing while the server is responsive', async () => {
    const stalls: number[] = [];
    stop = startEventLoopMonitor({ intervalMs: 20, thresholdMs: 200, onStall: ms => stalls.push(ms) });
    await sleep(150);
    expect(stalls).toEqual([]);
  });
});
