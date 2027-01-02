// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n, { loadLanguage } from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import type { ScopeSyncSettings } from '../../src/lib/api/seestarControl';
import { StoragePanel } from '../../src/components/telescopeControl/ops/StoragePanel';
import { SCOPE_SYNC_SETTINGS_KEY } from '../../src/components/telescopeControl/ops/helpers';

beforeAll(async () => { await i18n.changeLanguage('en'); });
afterEach(async () => { await i18n.changeLanguage('en'); });

const off = { syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false, keepFramesSaved: true, autoDeleteSubFrames: false };
const KEEP = 'Make sure the telescope saves every frame';
const AUTO_CLEANUP = 'Free up telescope space while imaging';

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
  it('has the three sync switches and the auto free-space switch off and the frame-saving switch on by default', () => {
    const html = render(<StoragePanel isDark id="a" canEdit />, { config: off, defaults: off });
    expect(html).toContain('Storage');
    for (const name of ['Sync when a plan target finishes', 'Sync when I stop a manual run', 'Also sync sub-frames', AUTO_CLEANUP]) {
      expect(html).toContain(name);
      expect(switchState(html, name)).toBe('false');
    }
    expect(switchState(html, KEEP)).toBe('true');
    expect(html).toContain('Not checked since the server started.');
  });

  it('says what the last frame-saving check found or did', () => {
    const at = '2026-12-05T01:37:00.000Z';
    const turned = render(<StoragePanel isDark id="a" canEdit />, { config: off, defaults: off, frameSaving: { at, before: 'mosaic', outcome: 'turnedOn', detail: null } });
    expect(turned).toContain('before the mosaic: Save every frame was off, so Nebulis turned it on.');
    const already = render(<StoragePanel isDark id="a" canEdit />, { config: off, defaults: off, frameSaving: { at, before: 'plan', outcome: 'alreadyOn', detail: null } });
    expect(already).toContain('before the plan: the telescope was already saving its frames.');
    const failed = render(<StoragePanel isDark id="a" canEdit />, { config: off, defaults: off, frameSaving: { at, before: 'run', outcome: 'failed', detail: 'timed out' } });
    expect(failed).toContain('could not be turned on (timed out). Turn it on in the Seestar app.');
    expect(failed).toContain('text-red-500');
  });

  it('offers no frame-saving switch when an older server does not have it', () => {
    const older = { syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false } as typeof off;
    const html = render(<StoragePanel isDark id="a" canEdit />, { config: older, defaults: older });
    expect(html).not.toContain(KEEP);
    expect(html).not.toContain(AUTO_CLEANUP);
    expect(html).not.toContain('Not checked since the server started.');
  });

  it('offers no auto free-space switch when an older server does not have it', () => {
    const older = { syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false, keepFramesSaved: true } as typeof off;
    const html = render(<StoragePanel isDark id="a" canEdit />, { config: older, defaults: older });
    expect(html).toContain(KEEP);
    expect(html).not.toContain(AUTO_CLEANUP);
  });

  it('says the frame-saving check in every language', async () => {
    for (const lang of ['de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      await loadLanguage(lang);
      const html = render(<StoragePanel isDark id="a" canEdit />, { config: off, defaults: off, frameSaving: { at: '2026-12-05T01:37:00.000Z', before: 'mosaic', outcome: 'turnedOn', detail: null } });
      expect(html).not.toContain('frameSaving.');
      expect(html).not.toContain('switches.keepFramesSaved');
      expect(html).not.toContain('before.mosaic');
    }
  });

  it('shows each switch as it is saved', () => {
    const html = render(<StoragePanel isDark id="a" canEdit />, { config: { syncAfterPlanTarget: true, syncAfterManualRun: false, syncSubFrames: true, keepFramesSaved: false, autoDeleteSubFrames: true }, defaults: off });
    expect(switchState(html, KEEP)).toBe('false');
    expect(switchState(html, 'Sync when a plan target finishes')).toBe('true');
    expect(switchState(html, 'Sync when I stop a manual run')).toBe('false');
    expect(switchState(html, 'Also sync sub-frames')).toBe('true');
    expect(switchState(html, AUTO_CLEANUP)).toBe('true');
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
    expect(tags).toHaveLength(5);
    for (const tag of tags) expect(tag).toContain('disabled=""');
  });

  it('still draws its labels, switches disabled, before the settings have loaded', () => {
    const html = render(<StoragePanel isDark id="a" canEdit />);
    expect(html).toContain('Sync when a plan target finishes');
    for (const tag of html.match(/<button[^>]*role="switch"[^>]*>/g) ?? []) expect(tag).toContain('disabled=""');
  });
});
