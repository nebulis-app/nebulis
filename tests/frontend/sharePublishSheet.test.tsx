// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n from '../../src/i18n';
import { PublishSheet } from '../../src/components/share/PublishSheet';
import type { AlbumSummary } from '../../src/lib/api/shares';

// The dropdowns are the shared Select, which asks the theme for its colors.
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

const album: AlbumSummary = {
  id: 'a1',
  title: 'Winter',
  description: '',
  coverImageId: 'p1',
  createdAt: 1,
  updatedAt: 1,
  imageCount: 2,
};

function render(element: ReactElement): string {
  const client = new QueryClient();
  return renderToStaticMarkup(<QueryClientProvider client={client}>{element}</QueryClientProvider>);
}

describe('publish sheet', () => {
  it('offers the lifetimes and defaults the counts off', () => {
    const html = render(<PublishSheet album={album} onDone={() => {}} onCancel={() => {}} />);
    expect(html).toContain('Winter');
    expect(html).toContain('New link');
    expect(html).toContain('7 days');
    expect(html).toContain('30 days');
    expect(html).toContain('90 days');
    expect(html).toContain('Count views');
    expect(html).toContain('Include the full-size picture');
    expect(html).toContain('Publish');
    expect(html).not.toMatch(/sharing\.[A-Za-z]+/);
    // Both checkboxes start unchecked.
    expect(html).not.toContain('checked');
  });
});
