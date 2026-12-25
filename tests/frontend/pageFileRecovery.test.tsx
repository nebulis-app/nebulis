// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, Suspense, type ComponentType, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import i18n from '../../src/i18n';
import { installPreloadErrorHandler, lazyRoute, reloadOnceForStaleChunk } from '../../src/lib/chunkReload';
import { RouteErrorBoundary } from '../../src/components/RouteErrorBoundary';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RAW = 'Failed to fetch dynamically imported module';
const reload = vi.fn();
const fetchMock = vi.fn();
const serverDown = () => fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
const serverUp = () => fetchMock.mockResolvedValue({ ok: true });
const flush = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

let root: Root | null = null;
let container: HTMLElement;

async function mountBroken(wrap: (page: ReactNode) => ReactNode) {
  const Page = lazyRoute(() => Promise.reject<{ default: ComponentType }>(new TypeError(RAW)));
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(<MemoryRouter>{wrap(<Suspense fallback={null}><Page /></Suspense>)}</MemoryRouter>);
  });
  await flush();
}

const click = async (label: string) => {
  const button = [...container.querySelectorAll('button')].find(b => b.textContent === label);
  await act(async () => { button!.click(); });
  await flush();
};

beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => {
  sessionStorage.clear();
  reload.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { reload });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('automatic reload', () => {
  it('does not reload while the server does not answer', async () => {
    serverDown();
    await reloadOnceForStaleChunk();
    fetchMock.mockResolvedValue({ ok: false, status: 502 });
    await reloadOnceForStaleChunk();
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads once for a new deploy, and not again inside the cooldown', async () => {
    serverUp();
    await Promise.all([reloadOnceForStaleChunk(), reloadOnceForStaleChunk()]);
    await reloadOnceForStaleChunk();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('leaves a failed import failing, so it never turns into an undefined module', () => {
    serverDown();
    installPreloadErrorHandler();
    const event = new Event('vite:preloadError', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe.each([
  ['page boundary', (page: ReactNode) => <RouteErrorBoundary>{page}</RouteErrorBoundary>, 'Try again'],
  ['app boundary', (page: ReactNode) => <ErrorBoundary>{page}</ErrorBoundary>, 'Reload page'],
])('%s after a page file failed to load', (_name, wrap, button) => {
  it('says the server cannot be reached, and reloads only once it answers', async () => {
    serverDown();
    await mountBroken(wrap);
    expect(container.textContent).toContain("Can't reach the Nebulis server");
    expect(container.textContent).not.toContain(RAW);

    await click(button);
    expect(reload).not.toHaveBeenCalled();

    serverUp();
    await click(button);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reloads on request when the automatic reload did not fix it', async () => {
    serverUp();
    sessionStorage.setItem('nebulis-stale-chunk-reload', String(Date.now()));
    await mountBroken(wrap);
    expect(reload).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("Can't reach");

    await click(button);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
