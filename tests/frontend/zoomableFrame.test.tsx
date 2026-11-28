// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ZoomableFrame } from '../../src/components/telescopeControl/ZoomableFrame';

// React only batches updates inside act() when this is set.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeAll(() => {
  // jsdom has no ResizeObserver, and lays nothing out: give the box a real size so the zoom has room to work in.
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 700 });
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(props: { wheelZoom?: boolean; doubleClickZoom?: boolean } = {}): HTMLElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(
      <ZoomableFrame resetLabel="Reset zoom" {...props}>
        {({ scale }) => <span data-testid="scale">{scale.toFixed(2)}</span>}
      </ZoomableFrame>,
    );
  });
  return host.firstElementChild as HTMLElement;
}

const wheel = (el: HTMLElement, init: WheelEventInit) => act(() => {
  el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 200, clientY: 350, ...init }));
});
const scaleOf = () => Number(document.querySelector('[data-testid="scale"]')!.textContent);
const resetButton = () => document.querySelector<HTMLButtonElement>('button[aria-label="Reset zoom"]');

describe('ZoomableFrame', () => {
  it('starts on the whole picture with no reset button', () => {
    mount();
    expect(scaleOf()).toBe(1);
    expect(resetButton()).toBeNull();
  });

  it('zooms in on a trackpad pinch (a wheel event with Ctrl held) and shows the zoom on the reset button', () => {
    const frame = mount();
    wheel(frame, { ctrlKey: true, deltaY: -100 });
    expect(scaleOf()).toBeGreaterThan(1);
    expect(resetButton()?.textContent).toContain('×');
  });

  it('goes back to the whole picture from the reset button', () => {
    const frame = mount();
    wheel(frame, { ctrlKey: true, deltaY: -100 });
    act(() => resetButton()!.click());
    expect(scaleOf()).toBe(1);
    expect(resetButton()).toBeNull();
  });

  it('never zooms out past the whole picture, and stops at eight times', () => {
    const frame = mount();
    wheel(frame, { ctrlKey: true, deltaY: 400 });
    expect(scaleOf()).toBe(1);
    for (let i = 0; i < 30; i++) wheel(frame, { ctrlKey: true, deltaY: -200 });
    expect(scaleOf()).toBe(8);
  });

  it('leaves a plain wheel to the page unless the picture asks for it', () => {
    const small = mount();
    wheel(small, { deltaY: -400 });
    expect(scaleOf()).toBe(1);
    act(() => root?.unmount());
    host?.remove();

    const enlarged = mount({ wheelZoom: true });
    wheel(enlarged, { deltaY: -400 });
    expect(scaleOf()).toBeGreaterThan(1);
  });

  it('zooms in and out on a double click only where that is switched on', () => {
    const off = mount();
    act(() => { off.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 200, clientY: 350 })); });
    expect(scaleOf()).toBe(1);
    act(() => root?.unmount());
    host?.remove();

    const on = mount({ doubleClickZoom: true });
    act(() => { on.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 200, clientY: 350 })); });
    expect(scaleOf()).toBe(3);
    act(() => { on.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 200, clientY: 350 })); });
    expect(scaleOf()).toBe(1);
  });

  it('lets a finger scroll the page when not zoomed, and takes it over once zoomed', () => {
    const frame = mount();
    expect(frame.style.touchAction).toBe('pan-x pan-y');
    wheel(frame, { ctrlKey: true, deltaY: -100 });
    expect(frame.style.touchAction).toBe('none');
  });
});
