// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useProgressiveList } from '../../src/hooks/useProgressiveList';

/** Stands in for the browser's observer: the test decides when the marker comes into view. */
let reveal: (() => void) | null = null;
class FakeObserver {
  constructor(private readonly cb: IntersectionObserverCallback) {}
  observe() { reveal = () => this.cb([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
  disconnect() { reveal = null; }
  unobserve() {}
  takeRecords() { return []; }
}

function Grid({ items, step }: { items: number[]; step: number }) {
  const { visible, hasMore, setSentinel } = useProgressiveList(items, step);
  return (
    <div>
      {visible.map(n => <span key={n} data-testid="card">{n}</span>)}
      {hasMore && <div ref={setSentinel} data-testid="marker" />}
    </div>
  );
}

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

// React only flushes act() work when the environment says it is a test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
function show(items: number[], step: number): void {
  if (!root) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() => root!.render(<Grid items={items} step={step} />));
}
const cards = () => host!.querySelectorAll('[data-testid="card"]').length;
const marker = () => host!.querySelector('[data-testid="marker"]');

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
  reveal = null;
});

describe('useProgressiveList', () => {
  it('mounts one step, then another each time the marker comes into view, and drops the marker at the end', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    show(range(25), 10);
    expect(cards()).toBe(10);
    act(() => reveal?.());
    expect(cards()).toBe(20);
    act(() => reveal?.());
    expect(cards()).toBe(25);
    expect(marker()).toBeNull();
  });

  it('goes back to one step when the list changes', () => {
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    show(range(25), 10);
    act(() => reveal?.());
    expect(cards()).toBe(20);
    show(range(30), 10);
    expect(cards()).toBe(10);
  });

  it('keeps its place when the caller hands over an equal list in a new array', () => {
    // The Library page did this while its filter list loaded, and a reset on every render is a render loop.
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    show(range(25), 10);
    act(() => reveal?.());
    show(range(25), 10);
    expect(cards()).toBe(20);
  });

  it('shows everything when the browser has no observer', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    show(range(25), 10);
    expect(cards()).toBe(25);
    expect(marker()).toBeNull();
  });
});
