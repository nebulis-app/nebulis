// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { motionForSlot, slideDurationMs } from '../../src/components/gallery/slideStyle';
import { clearSlideFocusCache, loadSlideFocus } from '../../src/components/gallery/slideFocus';
import { SlideLayer } from '../../src/components/gallery/SlideLayer';
import { FADE_MS, TOTAL_MS, ZOOM_TOTAL_MS } from '../../src/components/gallery/galleryUtils';
import { getSlideFocus } from '../../src/lib/api/library';
import type { LibraryImage } from '../../src/lib/api/library';

vi.mock('../../src/lib/api/library', () => ({
  getSlideFocus: vi.fn(),
  getLibraryFileThumbnailUrl: (path: string, w: number, h: number) => `/thumb?path=${path}&w=${w}&h=${h}`,
}));

const focusFor = vi.mocked(getSlideFocus);
const image = { path: 'M31/a.jpg', downloadUrl: '/d', objectName: 'Andromeda' } as LibraryImage;
const found = { focus: { x: 0.4, y: 0.6, size: 0.3, source: 'solve' as const } };
const cancel = vi.fn();
const animate = vi.fn(() => ({ cancel, pause: vi.fn(), play: vi.fn(), currentTime: 0 as number }));

beforeEach(() => {
  focusFor.mockReset();
  animate.mockClear();
  cancel.mockClear();
  clearSlideFocusCache();
  Element.prototype.animate = animate as unknown as Element['animate'];
});
afterEach(() => {
  act(() => roots.splice(0).forEach(root => root.unmount()));
  vi.useRealTimers();
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];

/** Render a layer, let the focus answer arrive, then report the picture as loaded. */
async function show(motion: 'kenBurns' | 'zoomOut', opacity: 0 | 1 = 1) {
  const container = document.createElement('div');
  const root = createRoot(container);
  roots.push(root);
  const rerender = (next: 0 | 1) => act(async () => { root.render(<SlideLayer image={image} opacity={next} motion={motion} />); });
  await rerender(opacity);
  const img = container.querySelector('img')!;
  Object.defineProperty(img, 'naturalWidth', { value: 2000, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: 1500, configurable: true });
  await act(async () => { img.dispatchEvent(new Event('load')); });
  return { rerender, img };
}

describe('motionForSlot', () => {
  it('gives each style its motion, alternating for mix', () => {
    expect([motionForSlot('kenBurns', 0, false), motionForSlot('kenBurns', 1, false)]).toEqual(['kenBurns', 'kenBurns']);
    expect([motionForSlot('zoomOut', 0, false), motionForSlot('zoomOut', 1, false)]).toEqual(['zoomOut', 'zoomOut']);
    expect([motionForSlot('mix', 0, false), motionForSlot('mix', 1, false)]).toEqual(['kenBurns', 'zoomOut']);
  });

  it('never zooms and turns when reduced motion is asked for', () => {
    expect(motionForSlot('zoomOut', 1, true)).toBe('kenBurns');
    expect(motionForSlot('mix', 1, true)).toBe('kenBurns');
  });
});

describe('slideDurationMs', () => {
  it('stays about twice as long on a Zoom out slide', () => {
    expect(slideDurationMs('kenBurns')).toBe(TOTAL_MS);
    expect(slideDurationMs('zoomOut')).toBe(22_000);
  });
});

describe('loadSlideFocus', () => {
  it('resolves null when the request fails, and asks again next time', async () => {
    focusFor.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(found);
    expect(await loadSlideFocus('M31/a.jpg')).toBeNull();
    expect(await loadSlideFocus('M31/a.jpg')).toMatchObject({ x: 0.4 });
  });

  it('gives up after 2000 ms', async () => {
    vi.useFakeTimers();
    focusFor.mockReturnValue(new Promise(() => {}));
    const result = loadSlideFocus('M31/slow.jpg');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await result).toBeNull();
  });

  it('keeps a slow request, so the late answer is used without asking again', async () => {
    vi.useFakeTimers();
    let answer: (value: typeof found) => void = () => {};
    focusFor.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    const first = loadSlideFocus('M31/slow.jpg');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await first).toBeNull();
    answer(found);
    expect(await loadSlideFocus('M31/slow.jpg')).toMatchObject({ x: 0.4 });
    expect(focusFor).toHaveBeenCalledTimes(1);
  });
});

describe('SlideLayer', () => {
  it('plays Ken Burns, at 2048 px, when Zoom out has no focus', async () => {
    focusFor.mockResolvedValue({ focus: null });
    const { img } = await show('zoomOut');
    expect(animate).not.toHaveBeenCalled();
    expect(img.getAttribute('src')).toContain('w=2048');
  });

  it('loads 1200 px for Ken Burns and asks for no focus', async () => {
    const { img } = await show('kenBurns');
    expect(img.getAttribute('src')).toContain('w=1200');
    expect(focusFor).not.toHaveBeenCalled();
  });

  it('plays the zoom path when there is a focus', async () => {
    focusFor.mockResolvedValue(found);
    const { img } = await show('zoomOut');
    expect(img.getAttribute('src')).toContain('w=2048');
    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, timing] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions];
    expect(frames).toHaveLength(61);
    expect(timing.duration).toBe(ZOOM_TOTAL_MS + FADE_MS);
  });

  it('holds the opening frame while hidden and starts when it comes into view', async () => {
    focusFor.mockResolvedValue(found);
    const { rerender } = await show('zoomOut', 0);
    const animation = animate.mock.results[0]!.value;
    expect(animation.pause).toHaveBeenCalled();
    expect(animation.play).not.toHaveBeenCalled();
    await rerender(1);
    expect(animation.play).toHaveBeenCalledTimes(1);
    expect(animation.currentTime).toBe(0);
  });

  it('leaves the motion running when it fades out', async () => {
    focusFor.mockResolvedValue(found);
    const { rerender } = await show('zoomOut');
    const animation = animate.mock.results[0]!.value;
    animation.pause.mockClear();
    await rerender(0);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animation.pause).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('starts with Ken Burns when the focus is not there as the slide begins, and stays with it', async () => {
    vi.useFakeTimers();
    let answer: (value: typeof found) => void = () => {};
    focusFor.mockReturnValue(new Promise(resolve => { answer = resolve; }));
    const container = document.createElement('div');
    const root = createRoot(container);
    roots.push(root);
    await act(async () => { root.render(<SlideLayer image={image} opacity={1} motion="zoomOut" />); });
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(container.querySelector('img')).not.toBeNull();
    await act(async () => { answer(found); await vi.advanceTimersByTimeAsync(0); });
    await act(async () => { container.querySelector('img')!.dispatchEvent(new Event('load')); });
    expect(animate).not.toHaveBeenCalled();
  });

  it('recomputes the path after a resize', async () => {
    focusFor.mockResolvedValue(found);
    await show('zoomOut');
    await act(async () => {
      window.innerWidth = 700;
      window.innerHeight = 900;
      window.dispatchEvent(new Event('resize'));
    });
    expect(cancel).toHaveBeenCalled();
    expect(animate).toHaveBeenCalledTimes(2);
  });
});
