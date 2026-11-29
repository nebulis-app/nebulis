import { describe, expect, it, vi } from 'vitest';
import { ControlStreamLoop, STREAM_HEARTBEAT_MS, type StreamSource } from '../../server/lib/seestar/controlStream';

function setup(sources: Record<string, StreamSource>) {
  let now = 1_000_000;
  const sent: Array<[string, unknown]> = [];
  const heartbeat = vi.fn();
  const loop = new ControlStreamLoop({ sources, send: (e, d) => { sent.push([e, d]); }, heartbeat, now: () => now });
  return { loop, sent, heartbeat, advance: (ms: number) => { now += ms; } };
}

describe('ControlStreamLoop', () => {
  it('sends every source once on the first pass', async () => {
    const t = setup({ a: { everyMs: 1000, read: () => ({ n: 1 }) }, b: { everyMs: 1000, read: () => 'x' } });
    await t.loop.tick();
    expect(t.sent).toEqual([['a', { n: 1 }], ['b', 'x']]);
  });

  it('sends a source again only when its value changed', async () => {
    let n = 1;
    const t = setup({ a: { everyMs: 1000, read: () => ({ n }) } });
    await t.loop.tick();
    t.advance(1000);
    await t.loop.tick();
    expect(t.sent).toHaveLength(1);
    n = 2;
    t.advance(1000);
    await t.loop.tick();
    expect(t.sent).toEqual([['a', { n: 1 }], ['a', { n: 2 }]]);
  });

  it('reads a source no more often than its interval', async () => {
    const read = vi.fn(() => ({ at: Math.random() }));
    const t = setup({ slow: { everyMs: 5000, read } });
    await t.loop.tick();
    t.advance(1000); await t.loop.tick();
    t.advance(1000); await t.loop.tick();
    expect(read).toHaveBeenCalledTimes(1);
    t.advance(3000); await t.loop.tick();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('skips a read that throws and carries on with the other sources', async () => {
    const t = setup({ bad: { everyMs: 1000, read: () => { throw new Error('unreachable'); } }, good: { everyMs: 1000, read: () => 1 } });
    await t.loop.tick();
    expect(t.sent).toEqual([['good', 1]]);
  });

  it('sends nothing for null, so a source can say "nothing to report"', async () => {
    const t = setup({ a: { everyMs: 1000, read: () => null } });
    await t.loop.tick();
    expect(t.sent).toEqual([]);
  });

  it('waits for an async source, and never overlaps two passes', async () => {
    let release: () => void = () => {};
    const read = vi.fn(() => new Promise<number>(resolve => { release = () => resolve(7); }));
    const t = setup({ a: { everyMs: 0, read } });
    const first = t.loop.tick();
    const second = t.loop.tick();
    release();
    await Promise.all([first, second]);
    expect(read).toHaveBeenCalledTimes(1);
    expect(t.sent).toEqual([['a', 7]]);
  });

  it('does not let a slow source delay the others', async () => {
    let release: () => void = () => {};
    const slow = vi.fn(() => new Promise<number>(resolve => { release = () => resolve(1); }));
    const t = setup({ slow: { everyMs: 0, read: slow }, fast: { everyMs: 0, read: () => 2 } });
    const pass = t.loop.tick();
    await Promise.resolve(); await Promise.resolve();
    expect(t.sent).toEqual([['fast', 2]]);
    t.advance(10);
    await t.loop.tick();
    expect(slow).toHaveBeenCalledTimes(1);
    release();
    await pass;
    expect(t.sent).toEqual([['fast', 2], ['slow', 1]]);
  });

  it('sends a heartbeat when nothing has been written for a while, and not before', async () => {
    const t = setup({ a: { everyMs: 1000, read: () => 1 } });
    await t.loop.tick();
    t.advance(STREAM_HEARTBEAT_MS - 1000); await t.loop.tick();
    expect(t.heartbeat).not.toHaveBeenCalled();
    t.advance(1500); await t.loop.tick();
    expect(t.heartbeat).toHaveBeenCalledTimes(1);
  });

  it('stops writing once closed', async () => {
    let n = 1;
    const t = setup({ a: { everyMs: 0, read: () => ({ n: n++ }) } });
    await t.loop.tick();
    t.loop.close();
    await t.loop.tick();
    expect(t.sent).toHaveLength(1);
  });
});
