// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { ScopeSyncSettings } from '../../src/lib/api/seestarControl';
import { StoragePanel } from '../../src/components/telescopeControl/ops/StoragePanel';
import { SCOPE_SYNC_SETTINGS_KEY } from '../../src/components/telescopeControl/ops/helpers';

beforeAll(async () => { await i18n.changeLanguage('en'); });
afterEach(async () => { await i18n.changeLanguage('en'); });

const off = { syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false };

function render(node: ReactElement, settings?: ScopeSyncSettings): string {
  const client = new QueryClient();
  if (settings) client.setQueryData(SCOPE_SYNC_SETTINGS_KEY('a'), settings);
  return renderToStaticMarkup(<ThemeProvider><QueryClientProvider client={client}>{node}</QueryClientProvider></ThemeProvider>);
}

/** The aria-checked value of the switch with this name. */
const switchState = (html: string, name: string): string | null => {
  const tag = html.match(new RegExp(`<button[^>]*aria-label="${name}"[^>]*>`))?.[0];
  return tag?.match(/aria-checked="(true|false)"/)?.[1] ?? null;
};

describe('the Storage card on Setup', () => {
  it('has the three switches, all off by default', () => {
    const html = render(<StoragePanel isDark id="a" canEdit />, { config: off, defaults: off });
    expect(html).toContain('Storage');
    for (const name of ['Sync when a plan target finishes', 'Sync when I stop a manual run', 'Also sync sub-frames']) {
      expect(html).toContain(name);
      expect(switchState(html, name)).toBe('false');
    }
  });

  it('shows each switch as it is saved', () => {
    const html = render(<StoragePanel isDark id="a" canEdit />, { config: { syncAfterPlanTarget: true, syncAfterManualRun: false, syncSubFrames: true }, defaults: off });
    expect(switchState(html, 'Sync when a plan target finishes')).toBe('true');
    expect(switchState(html, 'Sync when I stop a manual run')).toBe('false');
    expect(switchState(html, 'Also sync sub-frames')).toBe('true');
  });

  it('lets the sub-frame switch be set with both sync switches off', () => {
    const html = render(<StoragePanel isDark id="a" canEdit />, { config: off, defaults: off });
    const tag = html.match(/<button[^>]*aria-label="Also sync sub-frames"[^>]*>/)?.[0] ?? '';
    expect(tag).not.toContain('disabled=""');
  });

  it('is read only for someone who is not an admin', () => {
    const html = render(<StoragePanel isDark id="a" canEdit={false} />, { config: off, defaults: off });
    expect(html).toContain('Only an admin can change these.');
    const tags = html.match(/<button[^>]*role="switch"[^>]*>/g) ?? [];
    expect(tags).toHaveLength(3);
    for (const tag of tags) expect(tag).toContain('disabled=""');
  });

  it('still draws its labels, switches disabled, before the settings have loaded', () => {
    const html = render(<StoragePanel isDark id="a" canEdit />);
    expect(html).toContain('Sync when a plan target finishes');
    for (const tag of html.match(/<button[^>]*role="switch"[^>]*>/g) ?? []) expect(tag).toContain('disabled=""');
  });
});
