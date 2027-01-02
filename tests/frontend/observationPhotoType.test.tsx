// @vitest-environment jsdom
/** Log Observation refuses a photo it cannot store when it is chosen, not after Save. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import '../../src/i18n';
import { NewObservationForm } from '../../src/components/observations/NewObservationForm';

vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));
vi.mock('../../src/lib/api/telescopes', () => ({ listTelescopes: vi.fn().mockResolvedValue([]) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const input = () => document.querySelector<HTMLInputElement>('input[type=file]')!;
const preview = () => document.querySelector('img[alt="Preview"]');
const alertText = () => document.querySelector('[role=alert]')?.textContent ?? '';
const pick = async (name: string, type: string) => {
  Object.defineProperty(input(), 'files', { value: [new File(['x'], name, { type })], configurable: true });
  await act(async () => { input().dispatchEvent(new Event('change', { bubbles: true })); });
};

beforeEach(async () => {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(<QueryClientProvider client={new QueryClient()}><NewObservationForm onSuccess={() => {}} /></QueryClientProvider>); });
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });

it('refuses HEIC and says which types work', async () => {
  await pick('IMG_1.HEIC', 'image/heic');
  expect(alertText()).toMatch(/JPG.*PNG/);
  expect(preview()).toBeNull();
});

it('refuses a dropped WebP the same way', async () => {
  const zone = input().previousElementSibling!;
  await act(async () => {
    zone.dispatchEvent(Object.assign(new Event('drop', { bubbles: true, cancelable: true }), { dataTransfer: { files: [new File(['x'], 'a.webp', { type: 'image/webp' })] } }));
  });
  expect(alertText()).toMatch(/JPG.*PNG/);
});

it('clears the message once a JPG is chosen', async () => {
  await pick('IMG_1.HEIC', 'image/heic');
  await pick('a.jpg', 'image/jpeg');
  await vi.waitFor(async () => { await act(async () => {}); expect(preview()).not.toBeNull(); });
  expect(alertText()).toBe('');
});
