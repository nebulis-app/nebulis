// @vitest-environment jsdom
import { describe, it, expect, beforeAll, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ObjectIntegrationSection } from '../../src/components/objectDetail/ObjectIntegrationSection';
import type { IntegrationBreakdown } from '../../src/lib/api/library';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const saveIntegrationGoals = vi.fn<(...args: unknown[]) => Promise<undefined>>(async () => undefined);
vi.mock('../../src/lib/api/library', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/lib/api/library')>()),
  saveIntegrationGoals: (...args: unknown[]) => saveIntegrationGoals(...args),
}));

const DATA: IntegrationBreakdown = {
  objectId: 'NGC7635',
  totalFrames: 10,
  totalExposureSec: 1000,
  unreadableFrames: 0,
  filters: [
    { filter: 'Ha', frames: 10, exposureSec: 1000, goalSec: 36000, nights: [] },
    { filter: 'OIII', frames: 0, exposureSec: 0, goalSec: 7200, nights: [] },
  ],
};

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeAll(async () => {
  await i18n.changeLanguage('en');
  // jsdom has no layout, so no scrollIntoView; the editor scrolls itself into view when it opens.
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  saveIntegrationGoals.mockClear();
});

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['integration-by-filter', DATA.objectId], DATA);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <ObjectIntegrationSection objectId={DATA.objectId} isAdmin autoEdit />
      </ThemeProvider>
    </QueryClientProvider>,
  ));
}

const byLabel = <T extends HTMLElement>(label: string) => document.querySelector<T>(`[aria-label="${label}"]`);
const buttonNamed = (name: string) =>
  Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === name) as HTMLButtonElement | undefined;
const click = (el: HTMLElement | null | undefined) => act(() => { el!.click(); });

describe('clearing goals', () => {
  it('the X on a saved goal empties it, and Save sends it as 0 hours', async () => {
    open();
    click(byLabel('Clear the goal for OIII'));
    expect(byLabel<HTMLInputElement>('Goal in hours for OIII')!.value).toBe('');
    await act(async () => { buttonNamed('Save')!.click(); });
    expect(saveIntegrationGoals).toHaveBeenCalledWith('NGC7635', [
      { filter: 'Ha', goalSec: 36000 },
      { filter: 'OIII', goalSec: 0 },
    ]);
  });

  it('Clear all goals empties every goal, and Cancel leaves them saved', () => {
    open();
    click(buttonNamed('Clear all goals'));
    expect(byLabel<HTMLInputElement>('Goal in hours for Ha')!.value).toBe('');
    expect(byLabel<HTMLInputElement>('Goal in hours for OIII')!.value).toBe('');
    expect(buttonNamed('Clear all goals')).toBeUndefined();
    click(buttonNamed('Cancel'));
    expect(saveIntegrationGoals).not.toHaveBeenCalled();
  });

  it('a row added in the editor is removed outright', () => {
    open();
    click(buttonNamed('Add filter'));
    expect(byLabel('Filter name')).not.toBeNull();
    click(byLabel('Remove'));
    expect(byLabel('Filter name')).toBeNull();
  });
});
