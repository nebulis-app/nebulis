// @vitest-environment jsdom
// An object's ways out of the app (link, print, book) are one Share menu, not rows scattered through the ⋯ menu.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ObjectHero } from '../../src/components/objectDetail/ObjectHero';

vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true, isNight: false }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});

afterEach(() => { document.body.replaceChildren(); });

type Props = Parameters<typeof ObjectHero>[0];

async function render(over: Partial<Props>) {
  const host = document.body.appendChild(document.createElement('div'));
  const props = {
    displayName: 'Andromeda', eyebrow: '', imageSrc: null, imageFailed: true, onImageError: () => {}, onEditImage: null,
    telescopes: [], metrics: [], accent: '#f59e0b', isFavorite: false, onToggleFavorite: () => {},
    processingStatus: null, onChangeProcessingStatus: null, onAddObservation: null, onCompare: null, onCombine: null,
    onStack: null, onStackingExport: null, onFraming: null, onDownloadAll: () => {}, onSyncAllSubframes: null,
    onPlan: null, onEditDetails: null, onDelete: null, onReclassify: null, objectId: 'M31',
    ...over,
  } as unknown as Props;
  await act(async () => {
    createRoot(host).render(
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <ObjectHero {...props} />
        </QueryClientProvider>
      </MemoryRouter>,
    );
  });
  return host;
}

const items = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')];
const texts = () => items().map(i => i.textContent?.trim());
const click = async (el: HTMLElement | null | undefined) => {
  if (!el) throw new Error('nothing to click');
  await act(async () => { el.click(); });
};
const share = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('button[aria-haspopup="menu"]')].find(b => b.textContent?.trim() === 'Share');

describe('object share menu', () => {
  const all = () => ({ onShareObject: vi.fn(), onPrint: vi.fn(), onPrintStory: vi.fn(), onMakeBook: vi.fn() });

  it('says why a link cannot be made, and makes nothing, while sharing is off', async () => {
    const actions = all();
    const host = await render({ ...actions, shareUnavailable: 'Turn on sharing to send an album to someone.' });
    await click(share(host));
    const link = items()[0];
    expect(link.textContent).toContain('Turn on sharing to send an album to someone.');
    expect(link.getAttribute('aria-disabled')).toBe('true');
    await click(link);
    expect(actions.onShareObject).not.toHaveBeenCalled();
    expect(items()).toHaveLength(4);
  });

  it('lists link, both prints and the book for an admin', async () => {
    const host = await render(all());
    await click(share(host));
    expect(texts()).toEqual(['Share with a link…', 'Print / PDF', 'Print as a page', 'Make a book…']);
  });

  it('lists only the prints without share and book rights', async () => {
    const host = await render({ ...all(), onShareObject: null, onMakeBook: null });
    await click(share(host));
    expect(texts()).toEqual(['Print / PDF', 'Print as a page']);
  });

  it('has no Share button when there is nothing to put in it', async () => {
    expect(share(await render({}))).toBeUndefined();
  });

  it.each([
    ['Share with a link…', 'onShareObject'], ['Print / PDF', 'onPrint'], ['Print as a page', 'onPrintStory'], ['Make a book…', 'onMakeBook'],
  ] as const)('%s calls %s and closes the menu', async (label, key) => {
    const calls = all();
    const host = await render(calls);
    await click(share(host));
    await click(items().find(i => i.textContent?.trim() === label));
    expect(calls[key]).toHaveBeenCalledOnce();
    expect(items()).toEqual([]);
  });

  const press = async (key: string) => {
    await act(async () => {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
  };
  const focused = () => document.activeElement?.textContent?.trim();

  it('focuses the first item when it opens', async () => {
    const host = await render(all());
    await click(share(host));
    expect(focused()).toBe('Share with a link…');
  });

  it.each([
    [['ArrowDown'], 'Print / PDF'], [['ArrowUp'], 'Make a book…'], [['End'], 'Make a book…'], [['End', 'Home'], 'Share with a link…'],
  ])('%j moves focus to %s', async (keys, label) => {
    const host = await render(all());
    await click(share(host));
    for (const key of keys) await press(key);
    expect(focused()).toBe(label);
  });

  it.each(['Escape', 'Tab'])('%s closes it and returns focus to Share', async key => {
    const host = await render(all());
    await click(share(host));
    await press(key);
    expect(items()).toEqual([]);
    expect(document.activeElement).toBe(share(host));
  });

  it('returns focus to Share after a choice', async () => {
    const host = await render(all());
    await click(share(host));
    await click(items()[1]);
    expect(document.activeElement).toBe(share(host));
  });

  it('keeps those four out of the ⋯ menu', async () => {
    const host = await render(all());
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="More actions"]'));
    for (const moved of ['Share object', 'Print / PDF', 'Print as a page', 'Make a book…']) expect(texts()).not.toContain(moved);
  });
});
