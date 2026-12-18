import { describe, expect, it, vi } from 'vitest';
import { ArmCloseWatcher, type ArmReading, type ArmWatchDeps } from '../../server/lib/seestar/armCloseWatcher';

function setup(initial: ArmReading, enabled = true) {
  let reading: ArmReading | Error = initial;
  let clock = 1_000_000;
  const deps: ArmWatchDeps = {
    now: () => clock,
    scopes: () => [{ id: 't1', host: '10.0.0.5' }],
    enabled: () => enabled,
    read: async () => { if (reading instanceof Error) throw reading; return reading; },
    heaterOff: vi.fn(async () => {}),
  };
  const watcher = new ArmCloseWatcher(deps);
  return { watcher, deps, set: (next: ArmReading | Error) => { reading = next; }, advance: (ms: number) => { clock += ms; } };
}

describe('ArmCloseWatcher', () => {
  it('switches the heater off when it sees the arm close with the heater on', async () => {
    const t = setup({ armClosed: false, heaterOn: true });
    await t.watcher.tick();
    t.set({ armClosed: true, heaterOn: true });
    await t.watcher.tick();
    expect(t.deps.heaterOff).toHaveBeenCalledTimes(1);
  });

  it('does not repeat while the arm stays closed', async () => {
    const t = setup({ armClosed: false, heaterOn: true });
    await t.watcher.tick();
    t.set({ armClosed: true, heaterOn: true });
    await t.watcher.tick();
    await t.watcher.tick();
    await t.watcher.tick();
    expect(t.deps.heaterOff).toHaveBeenCalledTimes(1);
  });

  it('leaves a telescope that was already folded when it first looked', async () => {
    const t = setup({ armClosed: true, heaterOn: true });
    await t.watcher.tick();
    await t.watcher.tick();
    expect(t.deps.heaterOff).not.toHaveBeenCalled();
  });

  it('leaves a heater that is already off', async () => {
    const t = setup({ armClosed: false, heaterOn: false });
    await t.watcher.tick();
    t.set({ armClosed: true, heaterOn: false });
    await t.watcher.tick();
    expect(t.deps.heaterOff).not.toHaveBeenCalled();
  });

  it('does nothing when the setting is off', async () => {
    const t = setup({ armClosed: false, heaterOn: true }, false);
    await t.watcher.tick();
    t.set({ armClosed: true, heaterOn: true });
    await t.watcher.tick();
    expect(t.deps.heaterOff).not.toHaveBeenCalled();
  });

  it('does not take a failed read for a closing', async () => {
    const t = setup({ armClosed: false, heaterOn: true });
    await t.watcher.tick();
    t.set(new Error('unreachable'));
    await t.watcher.tick();
    t.set({ armClosed: false, heaterOn: true });
    await t.watcher.tick();
    expect(t.deps.heaterOff).not.toHaveBeenCalled();
  });

  it('acts on the closing after a dropped read', async () => {
    const t = setup({ armClosed: false, heaterOn: true });
    await t.watcher.tick();
    t.set(new Error('unreachable'));
    await t.watcher.tick();
    t.advance(60_000);
    t.set({ armClosed: true, heaterOn: true });
    await t.watcher.tick();
    expect(t.deps.heaterOff).toHaveBeenCalledTimes(1);
  });

  it('survives a heater that will not switch off', async () => {
    const t = setup({ armClosed: false, heaterOn: true });
    (t.deps.heaterOff as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('refused'));
    await t.watcher.tick();
    t.set({ armClosed: true, heaterOn: true });
    await expect(t.watcher.tick()).resolves.toBeUndefined();
  });

  describe('when to read', () => {
    function timed(active: boolean, initial: ArmReading) {
      let clock = 1_000_000;
      let reading: ArmReading | Error = initial;
      const read = vi.fn(async () => { if (reading instanceof Error) throw reading; return reading; });
      const deps: ArmWatchDeps = { scopes: () => [{ id: 't1', host: 'h' }], enabled: () => true, read, heaterOff: vi.fn(async () => {}), active: () => active, now: () => clock };
      return { watcher: new ArmCloseWatcher(deps), read, advance: (ms: number) => { clock += ms; }, set: (r: ArmReading | Error) => { reading = r; } };
    }

    it('reads an idle telescope with a heater off only every few minutes', async () => {
      const t = timed(false, { armClosed: false, heaterOn: false });
      await t.watcher.tick();
      t.advance(10_000); await t.watcher.tick();
      t.advance(10_000); await t.watcher.tick();
      expect(t.read).toHaveBeenCalledTimes(1);
      t.advance(5 * 60_000); await t.watcher.tick();
      expect(t.read).toHaveBeenCalledTimes(2);
    });

    it('keeps reading often while a run is going', async () => {
      const t = timed(true, { armClosed: false, heaterOn: false });
      for (let i = 0; i < 4; i++) { await t.watcher.tick(); t.advance(10_000); }
      expect(t.read).toHaveBeenCalledTimes(4);
    });

    it('keeps reading often while the heater is on, even with no run', async () => {
      const t = timed(false, { armClosed: false, heaterOn: true });
      for (let i = 0; i < 3; i++) { await t.watcher.tick(); t.advance(10_000); }
      expect(t.read).toHaveBeenCalledTimes(3);
    });

    it('backs off while the telescope does not answer', async () => {
      const t = timed(true, new Error('down'));
      await t.watcher.tick();
      t.advance(10_000); await t.watcher.tick();
      expect(t.read).toHaveBeenCalledTimes(1);
      t.advance(60_000); await t.watcher.tick();
      expect(t.read).toHaveBeenCalledTimes(2);
      t.advance(10_000); await t.watcher.tick();
      expect(t.read).toHaveBeenCalledTimes(2);
    });
  });
});
