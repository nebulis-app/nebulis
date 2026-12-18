// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import i18n, { loadLanguage } from '../../src/i18n';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { isSolarBodyId, PLANET_ZOOMS, SOLAR_BODY_IDS, type PlanetViewState } from '../../src/lib/api/seestarControl';
import { PlanetaryControls } from '../../src/components/telescopeControl/PlanetaryControls';
import { NativeImaging } from '../../src/components/telescopeControl/NativeImaging';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Saving a picture is the one call these tests make; everything else in the module is the real one.
const photoSaved = vi.hoisted(() => ({ lastPhoto: 'MyWorks/Planetary_photo/2026-11-14-064002-Venus.jpg' }));
vi.mock('../../src/lib/api/seestarControl', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/lib/api/seestarControl')>();
  return {
    ...original,
    takePlanetPhoto: vi.fn(async () => ({
      running: true, phase: 'live', message: null, target: 'Venus', exposureS: null, startedAt: null, endedAt: null, watch: null, stack: null,
      planet: { zoom: 1, centered: false, recording: null, lastPhoto: photoSaved.lastPhoto },
    })),
  };
});

// The autofocus job the card reads and starts; the test moves it from running to finished itself.
const focusJob = vi.hoisted(() => ({ state: null as null | Record<string, unknown>, started: 0 }));
vi.mock('../../src/lib/api/seestarAutofocus', async importOriginal => {
  const original = await importOriginal<typeof import('../../src/lib/api/seestarAutofocus')>();
  return {
    ...original,
    getAutofocus: vi.fn(async () => focusJob.state),
    startAutofocus: vi.fn(async () => {
      focusJob.started++;
      focusJob.state = { running: true, phase: 'running', outcome: null, samples: [], startPosition: 1400, finalPosition: null, fwhmBefore: null, fwhmAfter: null, durationS: null, startedAt: '2026-11-14T12:40:00.000Z', message: null };
      return focusJob.state;
    }),
    cancelAutofocus: vi.fn(async () => focusJob.state),
  };
});

beforeAll(async () => {
  await i18n.changeLanguage('en');
});
afterEach(async () => {
  await i18n.changeLanguage('en');
});

function render(node: ReactElement): string {
  return renderToStaticMarkup(
    <ThemeProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter>{node}</MemoryRouter></QueryClientProvider></ThemeProvider>,
  );
}

const idle: PlanetViewState = { zoom: null, centered: false, recording: null, lastPhoto: null };
const controls = (planet: Partial<PlanetViewState> = {}, isAdmin = true) => render(
  <PlanetaryControls isDark id="a" planet={{ ...idle, ...planet }} isAdmin={isAdmin} onState={() => {}} />,
);

describe('the planet view\'s controls', () => {
  it('offers centering, the zoom steps, a picture and two kinds of recording', () => {
    const html = controls();
    expect(html).toContain('Center on target');
    for (const scale of PLANET_ZOOMS) expect(html).toContain(`>${scale}x<`);
    expect(html).toContain('Save picture');
    expect(html).toContain('Record video');
    expect(html).toContain('Record raw');
    expect(html).not.toContain('Stop recording');
  });

  it('shows centering as pressed once the telescope is holding the planet', () => {
    expect(controls({ centered: false })).toMatch(/aria-pressed="false"[^>]*>[^]*?Center on target/);
    const html = controls({ centered: true });
    expect(html).toMatch(/aria-pressed="true"[^>]*>[^]*?Centered on target/);
  });

  it('presses the zoom step the telescope is at, and none when it did not say', () => {
    expect(controls({ zoom: 4 })).toMatch(/aria-pressed="true"[^>]*>4x</);
    expect(controls({ zoom: 4 })).toMatch(/aria-pressed="false"[^>]*>2x</);
    expect(controls({ zoom: null }).match(/aria-pressed="true"/g)).toBeNull();
  });

  it('swaps the record buttons for a stop button while recording, and names the kind', () => {
    const video = controls({ recording: 'mp4' });
    expect(video).toContain('Stop recording');
    expect(video).not.toContain('Record video');
    expect(controls({ recording: 'raw' })).toContain('Stop raw recording');
  });

  it('does not show the path of a picture saved earlier', () => {
    expect(controls({ lastPhoto: 'MyWorks/Planetary_photo/2026-11-07-061345-Jupiter.jpg' })).not.toContain('Saved on the telescope');
    expect(controls()).not.toContain('Saved on the telescope');
  });

  it('is read-only for someone who cannot control the telescope', () => {
    const html = controls({}, false);
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(6);
    for (const button of buttons) expect(button).toContain('disabled=""');
  });
});

describe('choosing a body for the telescope\'s own view', () => {
  const imaging = (goTo: Parameters<typeof NativeImaging>[0]['goTo']) => render(
    <NativeImaging isDark id="a" goTo={goTo} targetName={null} isAdmin otherBusy={false} usable recommendedLp={null} />,
  );

  it('has no row of buttons for the Moon, the Sun and the planets: they are found by search', () => {
    const html = imaging(null);
    for (const name of ['Moon', 'Sun', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']) expect(html).not.toContain(`>${name}<`);
    expect(html).not.toContain('Moon, Sun and planets');
  });

  it('presses the planet found by search and offers to image it, with a note about the first aim', () => {
    const html = imaging({ ra: 4.14, dec: 20.8, name: 'Uranus', solarBody: 'uranus' });
    expect(html).toContain('Image Uranus');
    expect(html).toContain('failed solve at the start is normal');
    // A planet is not stacked, so the stacking choices are not offered.
    expect(html).not.toContain('Mosaic');
  });

  it('keeps the search form visible for a planet found by search, so the search can be used again', () => {
    const html = render(<NativeImaging isDark id="a" goTo={{ ra: 4.14, dec: 20.8, name: 'Uranus', solarBody: 'uranus' }} targetName={null} isAdmin otherBusy={false} usable recommendedLp={null} aim={<p>AIM FORM</p>} />);
    expect(html).toMatch(/<div(?![^>]*hidden)[^>]*>\s*<p>AIM FORM<\/p>/);
  });

  it('treats a catalog pick as a stack, with no planet pressed', () => {
    const html = imaging({ ra: 0.71, dec: 41.3, name: 'M31' });
    expect(html).not.toMatch(/aria-pressed="true"[^>]*>(Moon|Sun|Mercury|Venus|Mars|Jupiter|Saturn|Uranus|Neptune)</);
    expect(html).toContain('Image M31');
  });

  it('matches the body ids the server accepts', () => {
    expect([...SOLAR_BODY_IDS]).toEqual(['moon', 'sun', 'mercury', 'venus', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune']);
    expect(isSolarBodyId('uranus')).toBe(true);
    expect(isSolarBodyId('pluto')).toBe(false);
    expect(isSolarBodyId(null)).toBe(false);
  });
});

describe('the planet controls in every language', () => {
  it.each(['en', 'de', 'es', 'fr', 'nl', 'it', 'pl', 'pt'])('leaves no key showing in %s', async lang => {
    await loadLanguage(lang);
    const html = render(
      <>
        <PlanetaryControls isDark id="a" planet={{ zoom: 2, centered: true, recording: null, lastPhoto: 'MyWorks/Planetary_photo/a.jpg' }} isAdmin onState={() => {}} />
        <PlanetaryControls isDark id="a" planet={{ ...idle, recording: 'raw' }} isAdmin onState={() => {}} />
        <NativeImaging isDark id="a" goTo={{ ra: 4.14, dec: 20.8, name: 'Uranus', solarBody: 'uranus' }} targetName={null} isAdmin otherBusy={false} usable recommendedLp={null} />
      </>,
    );
    expect(html).not.toMatch(/telescopeControl\.[a-zA-Z]/);
    expect(html).not.toContain('{{');
  });
});

describe('the saved-picture line', () => {
  it('shows where the picture went for a moment after saving, then goes away', async () => {
    vi.useFakeTimers();
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <ThemeProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter>
            <PlanetaryControls isDark id="a" planet={{ ...idle, zoom: 1 }} isAdmin onState={() => {}} />
          </MemoryRouter></QueryClientProvider></ThemeProvider>,
        );
      });
      expect(container.textContent).not.toContain('Saved on the telescope');
      const save = [...container.querySelectorAll('button')].find(b => b.textContent?.includes('Save picture'));
      expect(save).toBeDefined();
      await act(async () => { save!.click(); await vi.advanceTimersByTimeAsync(0); });
      expect(container.textContent).toContain(`Saved on the telescope: ${photoSaved.lastPhoto}`);
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(container.textContent).toContain('Saved on the telescope');
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(container.textContent).not.toContain('Saved on the telescope');
    } finally {
      act(() => root.unmount());
      container.remove();
      vi.useRealTimers();
    }
  });

  it.each(['en', 'de', 'es', 'fr', 'nl', 'it', 'pl', 'pt'])('has its text in %s', async lang => {
    await loadLanguage(lang);
    const line = i18n.t('telescopeControl.mission.native.planet.saved', { ns: 'settings', path: 'MyWorks/a.jpg' });
    expect(line).toContain('MyWorks/a.jpg');
    expect(line).not.toMatch(/telescopeControl\./);
  });
});

describe('the autofocus button', () => {
  const finished = (startedAt: string) => ({
    running: false, phase: 'done', outcome: 'focused', samples: [], startPosition: 1400, finalPosition: 1500, fwhmBefore: null, fwhmAfter: null, durationS: 20, startedAt, message: null,
  });
  const mountCard = async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ThemeProvider><QueryClientProvider client={new QueryClient()}><MemoryRouter>
          <PlanetaryControls isDark id="a" planet={{ ...idle, zoom: 1 }} isAdmin onState={() => {}} />
        </MemoryRouter></QueryClientProvider></ThemeProvider>,
      );
    });
    return { container, done: () => { act(() => root.unmount()); container.remove(); } };
  };
  const button = (container: HTMLElement, text: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(text));
  const sentence = () => i18n.t('telescopeControl.autofocus.nativeDone', { ns: 'settings', from: 1400, to: 1500, seconds: 20 });

  it('starts the telescope autofocus, shows how it went for a moment, then clears it', async () => {
    vi.useFakeTimers();
    focusJob.state = null;
    focusJob.started = 0;
    const { container, done } = await mountCard();
    try {
      await act(async () => { button(container, 'Autofocus')!.click(); await vi.advanceTimersByTimeAsync(0); });
      expect(focusJob.started).toBe(1);
      // While it runs the card offers to stop it, and says nothing yet about the result.
      expect(button(container, 'Stop focusing')).toBeDefined();
      expect(container.textContent).not.toContain(sentence());
      focusJob.state = finished('2026-11-14T12:40:00.000Z');
      await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
      expect(container.textContent).toContain(sentence());
      expect(button(container, 'Autofocus')).toBeDefined();
      await act(async () => { await vi.advanceTimersByTimeAsync(8500); });
      expect(container.textContent).not.toContain(sentence());
    } finally {
      done();
      vi.useRealTimers();
    }
  });

  it('does not show the result of a focus run earlier, from this card or another page', async () => {
    focusJob.state = finished('2026-11-13T03:00:00.000Z');
    const { container, done } = await mountCard();
    try {
      expect(container.textContent).not.toContain(sentence());
      expect(button(container, 'Autofocus')).toBeDefined();
    } finally {
      done();
    }
  });

  it('has its text in every language', async () => {
    for (const lang of ['en', 'de', 'es', 'fr', 'nl', 'it', 'pl', 'pt']) {
      await loadLanguage(lang);
      for (const key of ['autofocus', 'autofocusStop', 'autofocusHint']) {
        const text = i18n.t(`telescopeControl.mission.native.planet.${key}`, { ns: 'settings' });
        expect(text, `${lang} ${key}`).not.toMatch(/telescopeControl\./);
      }
    }
  });
});
