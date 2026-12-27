// @vitest-environment jsdom
import { describe, it, expect, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { NightsList } from '../../src/components/objectMedia/NightsList';
import type { MediaGroup, MediaItem, StackingPlan, StackingPlanGroup } from '../../src/lib/api/library';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

function group(over: Partial<MediaGroup>): MediaGroup {
  return {
    key: '2026-10-03|30.0s', label: '2026-10-03|30.0s', date: '2026-10-03', telescope: null, count: 3, subCount: 3, frames: 3,
    exposure: '30.0s', integrationSec: 90, integrationSource: 'subs', pinned: false, ...over,
  };
}

function render(observations: MediaGroup[], objectId = 'M31', items: MediaItem[] = []): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ThemeProvider>
          <NightsList objectId={objectId} observations={observations} items={items} />
        </ThemeProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('NightsList', () => {
  it('shows one row per night, with the totals of every exposure setting', () => {
    const html = render([
      group({}),
      group({ key: '2026-10-03|15.0s', exposure: '15.0s', count: 2, subCount: 2, frames: 2, integrationSec: 30 }),
      group({ key: '2026-10-04|30.0s', date: '2026-10-04', count: 1, subCount: 1, frames: 1, integrationSec: 30 }),
    ]);
    expect(html.match(/Open night/g)).toHaveLength(2);
    expect(html).toContain('5 frames');
    expect(html).toContain('2m');
    // Two nights get a totals row.
    expect(html).toContain('2 nights');
    expect(html).toContain('6 frames');
  });

  it('shows frames and integration read from the stacked files, marked as such, and no Quality column', () => {
    const html = render([
      group({ key: '2026-10-03|10.0s', exposure: null, count: 2, subCount: 0, frames: 120, integrationSec: 1200, integrationSource: 'stacks' }),
    ]);
    expect(html).toContain('120 × 10.0s');
    expect(html).toContain('20m');
    expect(html).toContain('From the frame count in the stacked file');
    expect(html).not.toContain('>Quality<');
    expect(html).toContain('Quality is measured from sub-frames');
  });

  it('does not count a stack Nebulis made as processed', () => {
    const picture = (path: string, source: string) =>
      ({ path, name: path, kind: 'processed', objectId: 'M31', date: '2026-10-03', groupKey: '2026-10-03|30.0s', processed: { source } }) as unknown as MediaItem;
    expect(render([group({})], 'M31', [picture('a.fit', 'nebulis-stack')])).not.toContain('1 processed');
    expect(render([group({})], 'M31', [picture('a.fit', 'nebulis-stack'), picture('b.jpg', 'user')])).toContain('1 processed');
  });

  it('keeps the Quality column once a night has sub-frames', () => {
    const html = render([group({})]);
    expect(html).toContain('>Quality<');
    expect(html).not.toContain('Quality is measured from sub-frames');
  });

  it('lays the nights out as cards in the grid layout', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ThemeProvider>
            <NightsList objectId="M31" observations={[group({}), group({ key: '2026-10-04|30.0s', date: '2026-10-04' })]} items={[]} layout="grid" />
          </ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(html.match(/aspect-video/g)).toHaveLength(2);
    expect(html).not.toContain('>Quality<');
  });

  it('offers the exposure settings only for a night shot at more than one', () => {
    const html = render([
      group({}),
      group({ key: '2026-10-03|15.0s', exposure: '15.0s', count: 2, subCount: 2, frames: 2, integrationSec: 30 }),
      group({ key: '2026-10-04|30.0s', date: '2026-10-04' }),
    ]);
    expect(html.match(/Show 2 exposure settings/g)).toHaveLength(1);
    expect(html).toContain('aria-expanded="false"');
    // Collapsed: the per-setting rows are not in the page yet.
    expect(html).not.toContain('15.0s');
  });

  it('does not count a picture with no exposure as a setting', () => {
    const html = render([
      group({}),
      group({ key: '2026-10-03|', exposure: null, count: 1, subCount: 0, frames: 0, integrationSec: null }),
    ]);
    expect(html).not.toContain('exposure settings');
    expect(html).toContain('1</span>');
  });

  it('names each setting once opened, even when it is made of pictures only', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const pictureOnly = (exposure: string) => group({
      key: `2026-10-18|${exposure}`, date: '2026-10-18', exposure: null, count: 1, subCount: 0, frames: 0, integrationSec: null,
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <ThemeProvider>
              <NightsList objectId="M31" observations={[pictureOnly('10.0s'), pictureOnly('20.0s')]} items={[]} />
            </ThemeProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
    expect(host.textContent).not.toContain('10.0s');
    // The settings count sits in the Frames cell as a small toggle; narrow screens get the fuller wording.
    const button = host.querySelector('button');
    expect(button?.textContent).toContain('2 settings');
    expect(host.textContent).toContain('Show 2 exposure settings');
    await act(async () => { button?.click(); });
    expect(host.textContent).toContain('10.0s');
    expect(host.textContent).toContain('20.0s');
    expect(host.querySelector('button')?.getAttribute('aria-expanded')).toBe('true');
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('shows each night\'s calibration from the stacking plan: darks, flats and bias', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    const found = { name: 'Darks_30s_Bin1_gain100_-8C', fileCount: 20, source: 'matched' };
    const plan = {
      groups: [{
        night: '2026-10-03', filter: null, exposureSec: 30, gain: 100, binning: 1, cameraAngleDeg: 16, precalibrated: false,
        dark: found, flat: null, flatDark: null, bias: null, issues: [{ code: 'no_flat', severity: 'error', params: { filter: '' } }],
      } as unknown as StackingPlanGroup],
    } as StackingPlan;
    client.setQueryData(['night-calibration', 'M31', '2026-10-03'], plan);
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ThemeProvider>
            <NightsList objectId="M31" observations={[group({})]} items={[]} />
          </ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(html).toContain('>Calibration<');
    expect(html).toMatch(/Darks<span class="sr-only">: found<\/span>/);
    expect(html).toMatch(/Flats<span class="sr-only">: missing<\/span>/);
    expect(html).toMatch(/Bias<span class="sr-only">: not needed<\/span>/);
  });

  it('has no Calibration column for the Sun, Moon and planets', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ThemeProvider>
            <NightsList objectId="Moon" observations={[group({})]} items={[]} showIntegration={false} />
          </ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(html).not.toContain('>Calibration<');
  });

  it('badges a night whose files sit under a variant, such as a mosaic, in both layouts', () => {
    const item = (objectId: string, groupKey: string) => ({ id: `${objectId}-${groupKey}`, kind: 'sub', objectId, groupKey }) as unknown as MediaItem;
    const observations = [group({}), group({ key: '2026-10-04|30.0s', date: '2026-10-04' })];
    const items = [item('M31_mosaic', '2026-10-03|30.0s'), item('M31', '2026-10-04|30.0s')];
    for (const layout of ['list', 'grid'] as const) {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
      const html = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <ThemeProvider>
              <NightsList objectId="M31" observations={observations} items={items} layout={layout} />
            </ThemeProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(html.match(/>Mosaic</g), layout).toHaveLength(1);
      // With the panels known, the badge counts them.
      const withPanels = renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <MemoryRouter>
            <ThemeProvider>
              <NightsList objectId="M31" observations={[group({ panels: ['1-1', '1-2', '2-1'] }), observations[1]]} items={items} layout={layout} />
            </ThemeProvider>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      expect(withPanels, layout).toContain('Mosaic · 3 panels');
      expect(html, layout).toContain('/observations/M31_mosaic/2026-10-03');
    }
  });

  it("asks for a variant night's calibration under the variant, even when its files are past the first page", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    const planFor = (night: string) => ({
      groups: [{
        night, filter: null, exposureSec: 30, gain: 100, binning: 1, precalibrated: false,
        dark: { name: 'Darks', fileCount: 20, source: 'matched' }, flat: null, flatDark: null, bias: null, issues: [],
      } as unknown as StackingPlanGroup],
    } as StackingPlan);
    client.setQueryData(['night-calibration', 'M31_mosaic', '2026-10-03'], planFor('2026-10-03'));
    client.setQueryData(['night-calibration', 'M31', '2026-10-04'], planFor('2026-10-04'));
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ThemeProvider>
            <NightsList objectId="M31" items={[]} observations={[
              group({ objectIds: ['M31_mosaic'] }),
              group({ key: '2026-10-04|30.0s', date: '2026-10-04', objectIds: ['M31'] }),
            ]} />
          </ThemeProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(html.match(/Darks<span class="sr-only">: found<\/span>/g)).toHaveLength(2);
    expect(html).toContain('/observations/M31_mosaic/2026-10-03');
    expect(html.match(/>Mosaic</g)).toHaveLength(1);
  });
});
