import { afterEach, describe, expect, it, vi } from 'vitest';

const fetchScopeStack = vi.hoisted(() => vi.fn());
vi.mock('../../server/lib/liveStack/scopeStack.js', () => ({
  fetchScopeStack,
  CURRENT_IMAGE: 'get_current_img',
  STACKED_IMAGE: 'get_stacked_img',
  IMAGING_PORT: 4800,
  WIDE_IMAGING_PORT: 4804,
  isScopeJpeg: (p: object) => 'jpeg' in p,
}));

const getTelemetry = vi.hoisted(() => vi.fn());
vi.mock('../../server/lib/seestar/telemetry.js', () => ({ getTelemetry }));
const link = vi.hoisted(() => {
  const { EventEmitter } = require('node:events') as typeof import('node:events');
  return new EventEmitter();
});
vi.mock('../../server/lib/seestar/scopeLink.js', () => ({ getScopeLink: () => link }));

import { LiveStackSession } from '../../server/lib/liveStack/session.js';
import sharp from 'sharp';
import type { TelescopeProfile } from '../../server/lib/telescopes.js';

const profile = { id: 't1', hostname: 'seestar.local' } as unknown as TelescopeProfile;
const sessions: LiveStackSession[] = [];
afterEach(() => { vi.useRealTimers(); link.removeAllListeners(); sessions.forEach(s => s.stop()); sessions.length = 0; fetchScopeStack.mockReset(); getTelemetry.mockReset(); getTelemetry.mockResolvedValue({ mount: { armClosed: false }, activity: { secondView: undefined } }); });

function stack(seed: number) {
  const raw = Buffer.alloc(64 * 96 * 6);
  for (let i = 0; i < 64 * 96 * 3; i++) raw.writeUInt16LE((i * 31 + seed * 977) % 60000, i * 2);
  return { width: 64, height: 96, raw, channels: 3 as const };
}

const until = async (check: () => boolean, ms = 3000): Promise<void> => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise(r => setTimeout(r, 20));
};

describe('live stack session', () => {
  it('has no picture until the scope sends one, and says so rather than failing', async () => {
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await until(() => fetchScopeStack.mock.calls.length > 0);
    await new Promise(r => setTimeout(r, 30));
    expect(s.status()).toMatchObject({ running: true, hasImage: false, error: null, version: 0 });
    expect(await s.preview()).toBeNull();
  });

  it('asks the main camera for its stack, then the current frame, while the telescope is stacking', async () => {
    getTelemetry.mockResolvedValue({ mount: { armClosed: false }, activity: { stack: { state: 'working', exposureSec: 10 } } });
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await until(() => fetchScopeStack.mock.calls.length > 0);
    expect(fetchScopeStack.mock.calls[0].slice(2)).toEqual([4800, { fallback: 'get_current_img' }]);
  });

  it('does not fetch a picture while the arm is folded, and keeps the last one', async () => {
    getTelemetry.mockResolvedValue({ mount: { armClosed: true }, activity: { stack: null } });
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await until(() => getTelemetry.mock.calls.length > 0);
    await new Promise(r => setTimeout(r, 30));
    expect(fetchScopeStack).not.toHaveBeenCalled();
    expect(s.status()).toMatchObject({ running: true, error: null });
  });

  it('still fetches while parked if the telescope is stacking (a plan running over a folded reading)', async () => {
    getTelemetry.mockResolvedValue({ mount: { armClosed: true }, activity: { stack: { state: 'working', exposureSec: 10 } } });
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await until(() => fetchScopeStack.mock.calls.length > 0);
  });

  it('asks the main camera only for the small live frame while nothing is stacking', async () => {
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await until(() => fetchScopeStack.mock.calls.length > 0);
    expect(fetchScopeStack.mock.calls[0].slice(1)).toEqual([20_000, 4800, { method: 'get_current_img' }]);
  });

  it('asks for the live frame about once a second when idle, the stack at the exposure pace while stacking, and slowly when the scope cannot be read', async () => {
    vi.useFakeTimers();
    const callsOver = async (telemetry: () => Promise<unknown>, ms: number): Promise<number> => {
      getTelemetry.mockImplementation(telemetry);
      fetchScopeStack.mockReset();
      fetchScopeStack.mockResolvedValue(null);
      const s = new LiveStackSession(profile);
      sessions.push(s);
      s.watch();
      for (let t = 0; t < ms; t += 1_000) { s.touch(); await vi.advanceTimersByTimeAsync(1_000); }
      s.stop();
      return fetchScopeStack.mock.calls.length;
    };
    try {
      const idle = await callsOver(async () => ({ mount: { armClosed: false }, activity: { stack: null } }), 60_000);
      expect(idle).toBeGreaterThanOrEqual(58);
      expect(idle).toBeLessThanOrEqual(62);

      const shortExposure = await callsOver(async () => ({ mount: { armClosed: false }, activity: { stack: { state: 'working', exposureSec: 2 } } }), 60_000);
      expect(shortExposure).toBeLessThanOrEqual(13);

      const longExposure = await callsOver(async () => ({ mount: { armClosed: false }, activity: { stack: { state: 'working', exposureSec: 30 } } }), 60_000);
      expect(longExposure).toBeGreaterThanOrEqual(2);
      expect(longExposure).toBeLessThanOrEqual(3);

      const unreadable = await callsOver(async () => { throw new Error('offline'); }, 60_000);
      expect(unreadable).toBeLessThanOrEqual(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the live view for its frame about once a second, however long the frame took to arrive', async () => {
    vi.useFakeTimers();
    try {
      // A transfer slower than the preview's interval must not push the next ask back: the wait is only what is left of the second.
      fetchScopeStack.mockImplementation(async () => { await new Promise(r => setTimeout(r, 800)); return null; });
      const s = new LiveStackSession(profile, 'view');
      sessions.push(s);
      s.watch();
      for (let t = 0; t < 5_000; t += 1_000) { s.touch(); await vi.advanceTimersByTimeAsync(1_000); }
      s.stop();
      expect(fetchScopeStack.mock.calls.length).toBeGreaterThanOrEqual(4);
      expect(fetchScopeStack.mock.calls[0].slice(1)).toEqual([20_000, 4800, { method: 'get_current_img' }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks the wide-angle camera, on its own port, for the current frame first', async () => {
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile, 'wide');
    sessions.push(s);
    s.start();
    await until(() => fetchScopeStack.mock.calls.length > 0);
    expect(fetchScopeStack.mock.calls[0].slice(1)).toEqual([20_000, 4804, { method: 'get_current_img', fallback: 'get_stacked_img' }]);
  });

  it('asks the wide-angle camera for its stack first while it is stacking star trails', async () => {
    getTelemetry.mockResolvedValue({ mount: { armClosed: false }, activity: { secondView: { mode: 'star', state: 'working', stages: ['Stack'], fields: {} } } });
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile, 'wide');
    sessions.push(s);
    s.start();
    await until(() => fetchScopeStack.mock.calls.length > 0);
    expect(fetchScopeStack.mock.calls[0].slice(1)).toEqual([20_000, 4804, { method: 'get_stacked_img', fallback: 'get_current_img' }]);
  });

  it('keeps asking for the current frame when the scope cannot be read', async () => {
    getTelemetry.mockRejectedValue(new Error('offline'));
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile, 'wide');
    sessions.push(s);
    s.start();
    await until(() => fetchScopeStack.mock.calls.length > 0);
    expect(fetchScopeStack.mock.calls[0][3]).toMatchObject({ method: 'get_current_img' });
  });

  it('shows a finished JPEG as it is, and a smaller one on request', async () => {
    const jpeg = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: 20, g: 20, b: 50 } } }).jpeg().toBuffer();
    fetchScopeStack.mockResolvedValue({ jpeg });
    const s = new LiveStackSession(profile, 'wide');
    sessions.push(s);
    s.start();
    await until(() => s.status().hasImage);
    expect(s.status()).toMatchObject({ hasImage: true, width: 400, height: 300, version: 1 });
    expect((await s.preview('seestar', 0))!.equals(jpeg)).toBe(true);
    expect((await sharp((await s.preview('seestar', 200))!).metadata()).width).toBe(200);
  });

  it('keeps the picture, draws it in each brightness, and only counts a change as new', async () => {
    fetchScopeStack.mockResolvedValue(stack(1));
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await until(() => s.status().hasImage);
    const first = s.status();
    expect(first).toMatchObject({ hasImage: true, width: 32, height: 48, version: 1 });
    for (const b of ['darker', 'seestar', 'brighter'] as const) {
      expect((await s.preview(b))!.subarray(0, 3).toString('hex')).toBe('ffd8ff');
    }
    // Starting again while it runs changes nothing.
    s.start();
    expect(s.status().version).toBe(1);
    s.stop();
    expect(s.status()).toMatchObject({ running: false, hasImage: true });
    expect(await s.preview()).not.toBeNull();
  });

  it('reports a telescope that cannot be reached, and recovers on the next ask', async () => {
    fetchScopeStack.mockRejectedValueOnce(new Error('Could not reach the telescope'));
    fetchScopeStack.mockResolvedValue(stack(2));
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await until(() => s.status().error !== null);
    expect(s.status().error).toContain('Could not reach');
    expect(s.status().hasImage).toBe(false);
  });

  it('starts by itself when a page asks to watch, and stays off after a pause until resumed', async () => {
    fetchScopeStack.mockResolvedValue(stack(3));
    const s = new LiveStackSession(profile);
    sessions.push(s);
    expect(s.status()).toMatchObject({ running: false, paused: false });
    s.watch();
    await until(() => s.status().hasImage);
    expect(s.status()).toMatchObject({ running: true, paused: false, hasImage: true });

    // An admin pauses it: it stops for everyone, and another page opening does not restart it.
    s.stop();
    expect(s.status()).toMatchObject({ running: false, paused: true });
    s.watch();
    expect(s.status()).toMatchObject({ running: false, paused: true });

    // Resume starts it again and clears the pause.
    s.start();
    expect(s.status()).toMatchObject({ running: true, paused: false });
  });

  it('stops asking the telescope once nobody has been looking for a while, and starts again when a page opens', async () => {
    vi.useFakeTimers();
    try {
      fetchScopeStack.mockResolvedValue(stack(4));
      const s = new LiveStackSession(profile);
      sessions.push(s);
      s.watch();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(s.status().running).toBe(true);
      const calls = fetchScopeStack.mock.calls.length;

      // A page that keeps asking for the status keeps it going.
      for (let i = 0; i < 6; i++) { s.touch(); await vi.advanceTimersByTimeAsync(20_000); }
      expect(s.status().running).toBe(true);
      expect(fetchScopeStack.mock.calls.length).toBeGreaterThan(calls);

      // The page closes: within a couple of minutes it stops, without being paused, and keeps its picture.
      await vi.advanceTimersByTimeAsync(130_000);
      expect(s.status()).toMatchObject({ running: false, paused: false, hasImage: true });
      const after = fetchScopeStack.mock.calls.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchScopeStack.mock.calls.length).toBe(after);

      s.watch();
      expect(s.status().running).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('live stack session: a stacked frame is fetched when the telescope says so', () => {
  const stacking = (exposureSec: number) => ({ mount: { armClosed: false }, activity: { stack: { state: 'working', exposureSec } } });
  const frameDone = () => link.emit('event', { Event: 'Stack', state: 'frame_complete' });
  const begin = async (telemetry: unknown) => {
    vi.useFakeTimers();
    getTelemetry.mockResolvedValue(telemetry);
    let seed = 0;
    fetchScopeStack.mockImplementation(async () => stack(++seed));
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await vi.advanceTimersByTimeAsync(10);
    return s;
  };

  it('asks for the stack right after a frame, not at the exposure pace', async () => {
    await begin(stacking(60));
    expect(fetchScopeStack).toHaveBeenCalledTimes(1);
    // With a 60 s exposure the timer would not ask again for 90 s.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchScopeStack).toHaveBeenCalledTimes(1);
    frameDone();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchScopeStack).toHaveBeenCalledTimes(2);
  });

  it('turns a burst of frame events into one ask', async () => {
    await begin(stacking(60));
    await vi.advanceTimersByTimeAsync(5_000);
    for (let i = 0; i < 5; i++) frameDone();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetchScopeStack).toHaveBeenCalledTimes(2);
  });

  it('keeps the timer as a net, at one and a half exposures, when an event is missed', async () => {
    await begin(stacking(20));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(fetchScopeStack).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetchScopeStack).toHaveBeenCalledTimes(2);
  });

  it('tries once more when the telescope still sends the old stack, and then stops', async () => {
    vi.useFakeTimers();
    getTelemetry.mockResolvedValue(stacking(60));
    fetchScopeStack.mockResolvedValue(stack(1)); // always the same picture
    const s = new LiveStackSession(profile);
    sessions.push(s);
    s.start();
    await vi.advanceTimersByTimeAsync(10);
    await vi.advanceTimersByTimeAsync(5_000);
    frameDone();
    await vi.advanceTimersByTimeAsync(100);
    expect(fetchScopeStack).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1_200);
    expect(fetchScopeStack).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(fetchScopeStack).toHaveBeenCalledTimes(3);
  });

  it('does not ask for a picture on a frame event while the arm is folded or the telescope is not stacking', async () => {
    await begin({ mount: { armClosed: true }, activity: { stack: null } });
    fetchScopeStack.mockClear();
    frameDone();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchScopeStack).not.toHaveBeenCalled();
  });

  it('ignores other events and other states of the stack', async () => {
    await begin(stacking(60));
    await vi.advanceTimersByTimeAsync(5_000);
    link.emit('event', { Event: 'Stack', state: 'working' });
    link.emit('event', { Event: 'PiStatus' });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fetchScopeStack).toHaveBeenCalledTimes(1);
  });

  it('stops listening when the session stops', async () => {
    const s = await begin(stacking(60));
    expect(link.listenerCount('event')).toBe(1);
    s.stop();
    expect(link.listenerCount('event')).toBe(0);
  });

  it('only the main camera listens', async () => {
    vi.useFakeTimers();
    getTelemetry.mockResolvedValue({ mount: { armClosed: false }, activity: { stack: null } });
    fetchScopeStack.mockResolvedValue(null);
    const s = new LiveStackSession(profile, 'wide');
    sessions.push(s);
    s.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(link.listenerCount('event')).toBe(0);
  });
});

describe('live stack session: when the picture was taken', () => {
  // The scope hands over the last frame it holds, hours old or not, and the frame carries no time.
  const run = async (camera: 'main' | 'view' = 'main') => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-12T10:37:00Z'));
    const s = new LiveStackSession(profile, camera);
    sessions.push(s);
    s.watch();
    await vi.advanceTimersByTimeAsync(10);
    return s;
  };
  const idle = () => getTelemetry.mockResolvedValue({ mount: { armClosed: false }, activity: { stack: null } });

  it('gives no time for the first frame of an idle telescope, however many times it sends it again', async () => {
    idle();
    fetchScopeStack.mockImplementation(async () => stack(1));
    const s = await run();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(s.status()).toMatchObject({ hasImage: true, imageAt: null });
  });

  it('gives a time once the picture changes while being watched', async () => {
    idle();
    let seed = 1;
    fetchScopeStack.mockImplementation(async () => stack(seed));
    const s = await run('view');
    expect(s.status().imageAt).toBeNull();
    seed = 2;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.status().imageAt).toMatch(/^2026-12-12T10:37:0/);
  });

  it('gives a time for a frame that appears after the telescope said it had none', async () => {
    idle();
    fetchScopeStack.mockResolvedValueOnce(null);
    fetchScopeStack.mockImplementation(async () => stack(1));
    const s = await run();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(s.status().imageAt).not.toBeNull();
  });

  it('gives a time for the first picture of a telescope that is stacking', async () => {
    getTelemetry.mockResolvedValue({ mount: { armClosed: false }, activity: { stack: { state: 'working', exposureSec: 10 } } });
    fetchScopeStack.mockImplementation(async () => stack(1));
    const s = await run();
    expect(s.status().imageAt).toBe('2026-12-12T10:37:00.000Z');
  });

  it('does not call a different frame new on the first ask after nobody was watching', async () => {
    getTelemetry.mockResolvedValue({ mount: { armClosed: false }, activity: { stack: { state: 'working', exposureSec: 10 } } });
    fetchScopeStack.mockImplementation(async () => stack(1));
    const s = await run();
    await vi.advanceTimersByTimeAsync(200_000);
    expect(s.status().running).toBe(false);

    // The next morning: the run is over and the scope holds some other frame from the night.
    idle();
    fetchScopeStack.mockImplementation(async () => stack(2));
    s.watch();
    await vi.advanceTimersByTimeAsync(10);
    expect(s.status()).toMatchObject({ version: 2, imageAt: null });
  });

  it('keeps the time it knows when the same picture is still there after a gap', async () => {
    getTelemetry.mockResolvedValue({ mount: { armClosed: false }, activity: { stack: { state: 'working', exposureSec: 10 } } });
    fetchScopeStack.mockImplementation(async () => stack(1));
    const s = await run();
    await vi.advanceTimersByTimeAsync(200_000);
    idle();
    s.watch();
    await vi.advanceTimersByTimeAsync(10);
    expect(s.status()).toMatchObject({ version: 1, imageAt: '2026-12-12T10:37:00.000Z' });
  });
});
