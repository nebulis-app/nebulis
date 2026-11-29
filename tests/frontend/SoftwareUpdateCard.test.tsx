// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '../../src/i18n';
import { UpdateBanner } from '../../src/components/UpdateBanner';
import { SoftwareUpdateCard } from '../../src/components/settings/SoftwareUpdateCard';
import { installState, autoUpdateDescriptionKey } from '../../src/lib/updateInstall';
import { ThemeProvider } from '../../src/hooks/useTheme';
import en from '../../src/locales/en/settings.json';

const COPY = en.softwareUpdate;
const NOTES = 'https://downloads.nebulis.app/app/v1/2.4.0/release-notes.html';

const STATUS = {
  platform: 'win-x64' as const, channel: 'stable' as const, autoUpdateEnabled: false,
  currentVersion: '2.3.0', currentBuild: 330, latestVersion: '2.4.0', latestBuild: 340,
  updateAvailable: true, mandatory: false, notesUrl: NOTES, staged: true,
  applyRequested: false, applyUnanswered: false, lastCheckedAt: 1, lastError: null,
};

function render(over: Partial<Record<keyof typeof STATUS, unknown>> = {}): string {
  const client = new QueryClient();
  client.setQueryData(['update-status'], { ...STATUS, ...over });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <SoftwareUpdateCard isDark form={{}} setForm={() => {}} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

const dom = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const button = (html: string, label: string) =>
  [...dom(html).querySelectorAll('button')].find(b => b.textContent?.trim() === label);

describe('notes for an available update', () => {
  it('links to the new release notes, not the installed changelog', () => {
    const link = dom(render()).querySelector(`a[href="${NOTES}"]`);
    expect(link?.textContent).toBe(COPY.whatsNew);
    expect(link?.getAttribute('target')).toBe('_blank');
    expect(link?.getAttribute('rel')).toContain('noreferrer');
  });

  it('never links a non-web address', () => {
    expect(dom(render({ notesUrl: 'javascript:alert(1)' })).querySelector('a[href^="javascript"]')).toBeNull();
  });
});

describe('install request that nothing picks up', () => {
  it('says the tray did not respond and offers Install again on Windows', () => {
    const html = render({ applyRequested: true, applyUnanswered: true });
    expect(dom(html).body.textContent).toContain(COPY.installUnansweredWindows);
    expect(button(html, COPY.installNow)?.disabled).toBe(false);
  });

  it('names the menu bar app on a Mac', () => {
    const html = render({ platform: 'mac-arm64', staged: false, applyRequested: true, applyUnanswered: true });
    expect(dom(html).body.textContent).toContain(COPY.installUnansweredMac);
  });

  it('shows Installing while the request is still fresh, also after a reload', () => {
    const html = render({ applyRequested: true });
    expect(button(html, COPY.installing)?.disabled).toBe(true);
    expect(dom(html).body.textContent).not.toContain(COPY.installUnansweredWindows);
  });
});

describe('installState', () => {
  const base = { applyRequested: false, applyUnanswered: false };
  it.each([
    [base, false, 'idle'],
    [base, true, 'installing'],
    [{ applyRequested: true, applyUnanswered: false }, false, 'installing'],
    [{ applyRequested: true, applyUnanswered: true }, true, 'unanswered'],
  ])('%o, queued here: %s → %s', (status, queued, expected) => {
    expect(installState(status, queued)).toBe(expected);
  });
});

describe('automatic update description', () => {
  it('does not promise a background download on a Mac, where nothing is downloaded unasked', () => {
    expect(autoUpdateDescriptionKey('mac-arm64')).toBe('softwareUpdate.autoUpdate.descriptionMac');
    expect(autoUpdateDescriptionKey('mac-x64')).toBe('softwareUpdate.autoUpdate.descriptionMac');
    expect(autoUpdateDescriptionKey('win-x64')).toBe('softwareUpdate.autoUpdate.description');
  });
});

describe('app-wide update banner', () => {
  function banner(over: Partial<Record<keyof typeof STATUS, unknown>> = {}): string {
    const client = new QueryClient();
    client.setQueryData(['update-status'], { ...STATUS, ...over });
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <ThemeProvider><UpdateBanner /></ThemeProvider>
      </QueryClientProvider>,
    );
  }

  it('links to the new release notes', () => {
    expect(dom(banner()).querySelector(`a[href="${NOTES}"]`)?.textContent).toBe(COPY.whatsNew);
  });

  it('says the tray did not respond and offers Install again', () => {
    const html = banner({ applyRequested: true, applyUnanswered: true });
    expect(dom(html).body.textContent).toContain(COPY.installUnansweredWindows);
    expect([...dom(html).querySelectorAll('button')].some(b => b.textContent === 'Install' && !b.disabled)).toBe(true);
  });

  it('keeps Install disabled while a request is fresh', () => {
    expect(button(banner({ applyRequested: true }), COPY.installing)?.disabled).toBe(true);
  });
});
