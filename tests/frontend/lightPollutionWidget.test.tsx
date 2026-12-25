// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import '../../src/i18n';
import { LightPollutionWidget } from '../../src/components/home/LightPollutionWidget';
import type { ObservingSite } from '../../src/lib/api/sites';

vi.mock('../../src/contexts/AuthContext', () => ({ useAuth: () => ({ isAdmin: false }) }));

const site = { id: 's1', name: 'Backyard', latitude: 36.1, longitude: -97.9, bortleClass: 8 } as ObservingSite;

/** `city` is what the lookup already answered; `undefined` means it has not answered yet. */
function render(city: string | null | undefined, tall = true, current: ObservingSite = site): string {
  const client = new QueryClient();
  if (city !== undefined) client.setQueryData(['location-name', current.latitude, current.longitude], city);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter><LightPollutionWidget site={current} tall={tall} /></MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('light pollution widget location', () => {
  it('names the city and state of the selected site', () => {
    expect(render('Prairie View, OK')).toContain('Prairie View, OK');
  });

  it('names it in the one-row size too', () => {
    expect(render('Prairie View, OK', false)).toContain('Prairie View, OK');
  });

  it('uses the site name when no city can be found', () => {
    expect(render(null)).toContain('Backyard');
  });

  it('shows no place until the lookup answers', () => {
    expect(render(undefined)).not.toContain('Backyard');
  });
});
