// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { CardBoundary } from '../../src/components/telescopeControl/CardBoundary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => { act(() => { root?.unmount(); }); root = null; document.body.innerHTML = ''; vi.restoreAllMocks(); });

function Broken(): never { throw new Error('a card with a bad reading'); }

describe('CardBoundary', () => {
  it('shows a note in place of a card that throws, and leaves what is outside it alone', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root?.render(<div><button>Stop all</button><CardBoundary><Broken /></CardBoundary></div>); });
    expect(host.querySelector('button')?.textContent).toBe('Stop all');
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('draws its children when nothing throws', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => { root?.render(<CardBoundary><p>fine</p></CardBoundary>); });
    expect(host.textContent).toBe('fine');
  });
});
