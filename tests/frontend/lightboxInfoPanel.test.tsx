// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { LightboxInfoPanel } from '../../src/components/lightbox/LightboxInfoPanel';
import { DetailsButton } from '../../src/components/lightbox/ViewerButtons';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const rows = [{ label: 'Object', value: 'Andromeda Galaxy' }];
const mounted: Array<() => void> = [];

function render(ui: React.ReactElement) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(ui));
  mounted.push(() => { act(() => root.unmount()); host.remove(); });
  return host;
}

const mouseDown = (target: Element) => act(() => { target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });

afterEach(() => { while (mounted.length) mounted.pop()!(); });

describe('image viewer details panel', () => {
  it('closes on a press anywhere outside it', () => {
    const onClose = vi.fn();
    render(<><div data-testid="stage" /><LightboxInfoPanel rows={rows} onClose={onClose} /></>);
    mouseDown(document.querySelector('[data-testid="stage"]')!);
    expect(onClose).toHaveBeenCalledTimes(1);
    mouseDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('stays open for a press inside it', () => {
    const onClose = vi.fn();
    render(<LightboxInfoPanel rows={rows} onClose={onClose} />);
    mouseDown(document.querySelector('aside dt')!);
    mouseDown(document.querySelector('aside')!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves the Details button to toggle it, so one click does not close and reopen it', () => {
    const onClose = vi.fn();
    render(<><DetailsButton open onToggle={() => {}} /><LightboxInfoPanel rows={rows} onClose={onClose} /></>);
    mouseDown(document.querySelector('button[aria-pressed]')!);
    mouseDown(document.querySelector('button[aria-pressed] svg')!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stops listening once it is gone, and calls the latest onClose', () => {
    const first = vi.fn();
    const second = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<LightboxInfoPanel rows={rows} onClose={first} />));
    act(() => root.render(<LightboxInfoPanel rows={rows} onClose={second} />));
    mouseDown(document.body);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    host.remove();
    mouseDown(document.body);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
