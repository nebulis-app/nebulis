// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '../../src/i18n';
import { BackToTop } from '../../src/components/ui/BackToTop';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;

function scrollWindowTo(y: number) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true });
  act(() => { window.dispatchEvent(new Event('scroll')); });
}

function mount() {
  container = document.createElement('div');
  container.innerHTML = '<main id="main-content" tabindex="-1"></main><div></div>';
  document.body.appendChild(container);
  root = createRoot(container.lastElementChild!);
  act(() => root!.render(<BackToTop isDark />));
}

const button = () => document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('layout.backToTop', { ns: 'common' })}"]`);

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  scrollWindowTo(0);
  vi.restoreAllMocks();
});

describe('BackToTop', () => {
  it('stays away until the page is more than two screens down', () => {
    mount();
    expect(button()).toBeNull();
    scrollWindowTo(window.innerHeight * 2);
    expect(button()).toBeNull();
    scrollWindowTo(window.innerHeight * 2 + 1);
    expect(button()).not.toBeNull();
  });

  it('jumps to the top without animating and keeps keyboard focus on the page', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    mount();
    scrollWindowTo(window.innerHeight * 5);
    act(() => button()!.click());
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
    expect(document.activeElement?.id).toBe('main-content');
  });
});
