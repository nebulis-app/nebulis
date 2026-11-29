import { describe, it, expect, vi, beforeEach } from 'vitest';

const view = { state: 'working', target_name: 'Preview' };
let stacking = false;
const stopView = vi.fn(async () => ({}));
const startViewHere = vi.fn(async () => ({}));
let armClosed = false;
let busy: string | null = null;

vi.mock('../../server/lib/seestar/native/commands.js', () => ({
  readViewState: async () => ({ result: { View: view } }),
  stopView: (...args: unknown[]) => stopView(...(args as [])),
  startViewHere: (...args: unknown[]) => startViewHere(...(args as [])),
}));
vi.mock('../../server/lib/seestar/native/channel.js', () => ({ isStacking: async () => stacking }));
vi.mock('../../server/lib/seestar/scopeControl.js', () => ({ readScopeState: async () => ({ armClosed }) }));
vi.mock('../../server/lib/seestar/native/activity.js', () => ({ currentTelescopeActivity: async () => busy }));

const { startPreview, stopPreview, previewRunning, forgetPreview } = await import('../../server/lib/seestar/native/previewView.js');
const link = {} as never;

beforeEach(() => {
  forgetPreview('t1');
  stopView.mockClear(); startViewHere.mockClear();
  view.state = 'working'; view.target_name = 'Preview';
  stacking = false; armClosed = false; busy = null;
});

describe('preview view', () => {
  it('starts a view where the scope points and ends it again', async () => {
    await startPreview('t1', link);
    expect(startViewHere).toHaveBeenCalledWith(link, false, 'Preview');
    expect(previewRunning('t1')).toBe(true);
    expect(await stopPreview('t1', link)).toBe(true);
    expect(stopView).toHaveBeenCalledTimes(1);
    expect(previewRunning('t1')).toBe(false);
  });

  it('refuses while the telescope is busy or parked, and starts nothing', async () => {
    busy = 'stacking';
    await expect(startPreview('t1', link)).rejects.toMatchObject({ status: 409, code: 'BUSY' });
    busy = null; armClosed = true;
    await expect(startPreview('t1', link)).rejects.toMatchObject({ status: 409, code: 'ARM_FOLDED' });
    expect(startViewHere).not.toHaveBeenCalled();
  });

  it('sends no stop once a run has replaced the view', async () => {
    await startPreview('t1', link);
    forgetPreview('t1');
    expect(await stopPreview('t1', link)).toBe(false);
    expect(stopView).not.toHaveBeenCalled();
  });

  it('never stops a view that is not its own, or one that is stacking', async () => {
    await startPreview('t1', link);
    view.target_name = 'M31';
    expect(await stopPreview('t1', link)).toBe(false);
    await startPreview('t1', link);
    view.target_name = 'Preview'; stacking = true;
    expect(await stopPreview('t1', link)).toBe(false);
    expect(stopView).not.toHaveBeenCalled();
  });
});
