// @vitest-environment jsdom
/** Closing with unsaved work asks first: the picture editor and Log Observation (Q7), and Settings (N9). */
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { ImageEditorModal } from '../../src/components/ImageEditorModal';
import { NewObservationModal } from '../../src/components/NewObservationModal';
import { SettingsPage } from '../../src/pages/Settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ isAdmin: true, isViewer: false, user: null }) }));

let root: Root;
const onClose = vi.fn();
beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => {
  onClose.mockReset();
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width'), addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });

async function show(node: ReactElement, at = '/') {
  // A real address: the guard compares a link with where the browser is.
  window.history.replaceState(null, '', at);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['settings'], { libraryNewDays: 7, snrGoal: 100, calibrationExpiryDays: 180 });
  const box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <ThemeProvider><BrowserRouter>{node}</BrowserRouter></ThemeProvider>
      </QueryClientProvider>,
    );
    await new Promise(r => setTimeout(r, 30));
  });
}
const button = (name: string) => [...document.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name)!;
const click = (el: Element) => act(async () => { el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); });
const escape = (on: EventTarget) => act(async () => { on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
const fill = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
const asking = () => document.querySelector('[role="alertdialog"]');

describe('the picture editor', () => {
  const editor = (
    <ImageEditorModal imageUrl="/api/library/file?path=M42/a.jpg" imageName="a.jpg" objectId="M42" date="2026-01-15" sourceKind="telescope"
      overwriteTarget={{ kind: 'telescope', path: 'M42/a.jpg' }} onClose={onClose} onSaved={() => {}} />
  );

  it('closes at once when nothing changed', async () => {
    await show(editor);
    await escape(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks on Escape after an edit, and closes on Discard only', async () => {
    await show(editor);
    await click(button('Horizontal'));
    await escape(document.body);
    expect(onClose).not.toHaveBeenCalled();
    expect(asking()).not.toBeNull();
    await click(button('Keep editing'));
    expect(asking()).toBeNull();
    await click(button('Close'));
    expect(onClose).not.toHaveBeenCalled();
    await click(button('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('leaves the field on the first Escape while typing', async () => {
    await show(editor);
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    await escape(field);
    expect(document.activeElement).not.toBe(field);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('Log Observation', () => {
  const form = <NewObservationModal isOpen onClose={onClose} objectId="M45" objectName="Pleiades" onSuccess={() => {}} />;

  it('closes at once when nothing was entered', async () => {
    await show(form);
    await escape(document.querySelector('#observation-notes')!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks on Escape and on Cancel once a note is typed', async () => {
    await show(form);
    await fill(document.querySelector<HTMLTextAreaElement>('#observation-notes')!, 'Clear, no wind');
    await escape(document.querySelector('#observation-notes')!);
    expect(onClose).not.toHaveBeenCalled();
    await click(button('Keep editing'));
    expect(document.querySelector<HTMLTextAreaElement>('#observation-notes')!.value).toBe('Clear, no wind');
    await click(button('Cancel'));
    await click(button('Discard'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Settings', () => {
  const app = (
    <>
      <Link to="/library">to library</Link><Link to="/settings?tab=library&section=gallery">to gallery page</Link>
      <Routes><Route path="/settings" element={<SettingsPage />} /><Route path="/library" element={<p>the library</p>} /></Routes>
    </>
  );
  const days = () => document.querySelector<HTMLInputElement>('input[type="number"]')!;
  const link = (text: string) => [...document.querySelectorAll('a')].find(a => a.textContent === text)!;

  it('asks before a link leaves with unsaved changes, and stays or leaves as told', async () => {
    await show(app, '/settings?tab=library&section=display');
    await fill(days(), '30');
    await click(link('to library'));
    expect(document.body.textContent).toContain('Leave without saving?');
    expect(document.body.textContent).not.toContain('the library');
    await click(button('Cancel'));
    expect(days().value).toBe('30');
    await click(link('to library'));
    await click(button('Leave'));
    expect(document.body.textContent).toContain('the library');
  });

  it('does not ask for another page of Settings, which keeps the changes', async () => {
    await show(app, '/settings?tab=library&section=display');
    await fill(days(), '30');
    await click(link('to gallery page'));
    expect(document.body.textContent).not.toContain('Leave without saving?');
    expect(button('Save changes')).toBeTruthy();
  });

  it('lets a number box be emptied and typed again', async () => {
    await show(app, '/settings?tab=library&section=display');
    await fill(days(), '');
    expect(days().value).toBe('');
    await fill(days(), '14');
    expect(days().value).toBe('14');
    await act(async () => { days().focus(); days().blur(); });
    expect(days().value).toBe('14');
  });
});
