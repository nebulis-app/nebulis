// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogPicture } from '../../src/components/ui/CatalogPicture';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); document.body.innerHTML = ''; });

const host = () => document.body.appendChild(document.createElement('div'));
const fail = (el: HTMLElement) => act(() => { el.querySelector('img')!.dispatchEvent(new Event('error')); });

describe('CatalogPicture', () => {
  it('shows a plain tile when a picture fails, tries once more, then stays plain', () => {
    const el = host(); const root = createRoot(el);
    act(() => root.render(<CatalogPicture src="/a?w=1" alt="M31" />));
    fail(el);
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('[data-no-picture]')?.getAttribute('aria-label')).toBe('M31');
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(el.querySelector('img')?.getAttribute('src')).toBe('/a?w=1&retry=1');
    fail(el);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(el.querySelector('img')).toBeNull();
  });

  it('starts over for another picture', () => {
    const el = host(); const root = createRoot(el);
    act(() => root.render(<CatalogPicture src="/a" alt="" />));
    fail(el);
    act(() => root.render(<CatalogPicture src="/b" alt="" />));
    expect(el.querySelector('img')?.getAttribute('src')).toBe('/b');
  });
});
