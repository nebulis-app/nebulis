// @vitest-environment jsdom
/** After midnight, Log Observation offers the night under way, as the Logbook does (Q17). */
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { NewObservationForm } from '../../src/components/observations/NewObservationForm';

const props = vi.hoisted(() => ({ date: null as { value: string; max?: string } | null }));
vi.mock('../../src/components/ui/DateField', () => ({ DateField: (p: { value: string; max?: string }) => { props.date = p; return null; } }));
afterEach(() => { vi.useRealTimers(); });

const openAt = (at: Date) => {
  vi.useFakeTimers({ now: at });
  renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}><ThemeProvider><NewObservationForm onSuccess={() => {}} /></ThemeProvider></QueryClientProvider>);
  return props.date!;
};

it('offers the evening before at 2 AM, and still allows today', () => {
  expect(openAt(new Date(2026, 11, 25, 2, 0))).toMatchObject({ value: '2026-12-24', max: '2026-12-25' });
});
it('offers today in the evening', () => {
  expect(openAt(new Date(2026, 11, 25, 21, 0)).value).toBe('2026-12-25');
});
