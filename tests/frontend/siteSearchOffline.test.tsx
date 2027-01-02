// @vitest-environment jsdom
/** A place search that cannot be run says so. Before, London had "No matches found" on a server with no internet. */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { SiteLocationSearch } from '../../src/components/settings/SiteEditorModal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
function Search() {
  const [query, setQuery] = useState<string | null>(null);
  return <SiteLocationSearch isDark savedName="" query={query} setQuery={setQuery} onSelect={() => {}} onClear={() => {}} />;
}
beforeAll(async () => { await i18n.changeLanguage('en'); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

it.each([
  [502, { ok: false, data: null, error: { code: 'GEOCODE_UNAVAILABLE', message: 'x' } }, "Couldn't search. Check the server's internet connection."],
  [200, { ok: true, data: [], error: null }, 'No matches'],
])('tells a failed search from a place that does not exist (%i)', async (status, body, said) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => {
    root.render(
      <ThemeProvider><QueryClientProvider client={new QueryClient()}>
        <Search />
      </QueryClientProvider></ThemeProvider>,
    );
  });
  const input = document.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'London');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 500));
  });
  await act(async () => { await new Promise(r => setTimeout(r, 100)); });
  expect(document.body.textContent).toContain(said);
});
