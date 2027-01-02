// @vitest-environment jsdom
/** Home says which day the next space station pass is, unless it is today at the site (O5). */
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, expect, it } from 'vitest';
import i18n from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { HomeWidgetBody } from '../../src/components/home/WidgetBodies';
import type { HomeData } from '../../src/components/home/useHomeData';

beforeAll(async () => { await i18n.changeLanguage('en'); });

const NOW = Date.parse('2026-12-25T09:40:00Z'); // Friday 2:40 AM in Phoenix
function card(start: string): string {
  const pass = { start: { t: start, az: 300, alt: 10 }, peak: { t: start, az: 0, alt: 60 }, end: { t: new Date(Date.parse(start) + 300_000).toISOString(), az: 90, alt: 10 } };
  const data = { now: NOW, issLoading: false, failed: {}, retryFailed: () => {}, iss: { site: { timezone: 'America/Phoenix' }, passes: [{ visible: pass }] } } as unknown as HomeData;
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(
    <ThemeProvider><MemoryRouter><HomeWidgetBody data={data} site={undefined as never} widget={{ id: 'iss', type: 'iss', size: { w: 3, h: 1 } } as never} /></MemoryRouter></ThemeProvider>,
  );
  return page.textContent ?? '';
}

it('names the day of a pass on another day', () => {
  expect(card('2026-12-26T13:29:00Z')).toContain('Sat 6:29');
});
it('leaves the day out for a pass today, by the site clock', () => {
  const text = card('2026-12-26T01:10:00Z'); // Friday 6:10 PM in Phoenix, already Saturday in UTC
  expect(text).toContain('6:10');
  expect(text).not.toMatch(/Fri|Sat/);
});
