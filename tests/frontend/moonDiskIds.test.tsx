// @vitest-environment jsdom
/** Two Moons of the same phase on one page each need their own gradients: a hidden first one left the second black (D12). */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { MoonDisk } from '../../src/components/ui/MoonDisk';

it('gives every Moon its own ids, and points each at them', () => {
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(
    <ThemeProvider><MoonDisk illumination={98} phase="Waxing Gibbous" /><MoonDisk illumination={98} phase="Waxing Gibbous" /></ThemeProvider>,
  );
  const moons = [...page.querySelectorAll('svg')].map(svg => ({
    ids: [...svg.querySelectorAll('[id]')].map(e => e.id),
    used: [...svg.innerHTML.matchAll(/url\(#([^)]+)\)/g)].map(m => m[1]),
  }));
  expect(moons).toHaveLength(2);
  expect(moons[0].ids.filter(id => moons[1].ids.includes(id))).toEqual([]);
  for (const moon of moons) {
    expect(moon.used.length).toBeGreaterThan(0);
    expect(moon.used.filter(id => !moon.ids.includes(id))).toEqual([]);
  }
});
