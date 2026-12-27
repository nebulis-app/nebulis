// @vitest-environment jsdom
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { SessionNotesModal } from '../../src/components/SessionNotesModal';
import type { ObservationNote } from '../../src/lib/api/notes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.hoisted(() => ({ getNote: vi.fn(), saveNote: vi.fn(), deleteNote: vi.fn() }));
vi.mock('../../src/lib/api/notes', () => api);
vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ isViewer: false }) }));

const STORED: ObservationNote = {
  id: 'n1', objectId: 'M45', date: '2026-01-15', bortleClass: null, seeingRating: null, transparencyRating: null,
  moonPhase: null, moonIllumination: null, equipment: '', notes: 'Clear sky', rating: null, location: '',
  createdAt: '2026-01-15T00:00:00.000Z', updatedAt: '2026-01-15T00:00:00.000Z',
};
const KEY = ['note', STORED.objectId, STORED.date];

let root: Root | null = null;
let container: HTMLElement | null = null;
let client: QueryClient;
const onClose = vi.fn();

beforeAll(async () => { await i18n.changeLanguage('en'); });
beforeEach(() => {
  api.getNote.mockResolvedValue(STORED);
  api.saveNote.mockReset();
  api.deleteNote.mockReset();
  onClose.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
});

function open() {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } } });
  client.setQueryData(KEY, STORED);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <SessionNotesModal objectId={STORED.objectId} date={STORED.date} onClose={onClose} />
      </ThemeProvider>
    </QueryClientProvider>,
  ));
}

const textarea = () => document.querySelector<HTMLTextAreaElement>('#session-notes-modal-notes')!;
const button = (name: string) =>
  Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === name)!;
const badge = (text: string) => Array.from(document.querySelectorAll('span')).some(s => s.textContent === text);
const alertText = () => document.querySelector('[role="alert"]')?.textContent;
const type = (value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea(), value);
  textarea().dispatchEvent(new Event('input', { bubbles: true }));
});
const press = (name: string) => act(async () => {
  button(name).click();
  await new Promise(resolve => setTimeout(resolve, 0));
});

describe('session notes save state', () => {
  it('reads Saved for the stored note and Not saved once the text differs', () => {
    open();
    expect(badge('Saved')).toBe(true);
    type('Clear sky, then clouds');
    expect(badge('Not saved')).toBe(true);
    expect(badge('Saved')).toBe(false);
    type('Clear sky');
    expect(badge('Saved')).toBe(true);
  });

  it('says so when the save fails, and keeps the text', async () => {
    api.saveNote.mockRejectedValue(new Error('Failed to fetch'));
    open();
    type('Clear sky, then clouds');
    await press('Save Notes');
    expect(alertText()).toBe('Your note was not saved. Try again.');
    expect(badge('Not saved')).toBe(true);
    expect(textarea().value).toBe('Clear sky, then clouds');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('follows a note that changed on the server while nothing was typed', async () => {
    open();
    await act(async () => {
      client.setQueryData(KEY, { ...STORED, notes: 'Clear sky\n\nFrom the phone', updatedAt: '2026-01-16T00:00:00.000Z' });
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(textarea().value).toBe('Clear sky\n\nFrom the phone');
    expect(badge('Saved')).toBe(true);
  });
});
