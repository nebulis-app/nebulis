// @vitest-environment jsdom
import fs from 'fs';
import path from 'path';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThemeProvider, themeFromSaved, themeToSaved, THEME_OPTIONS, useTheme } from '../../src/hooks/useTheme';
import { UI_SETTINGS_HYDRATED_EVENT } from '../../src/lib/uiSettings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const root = document.documentElement;
let mounted: Root;
const seen: { theme?: ReturnType<typeof useTheme> } = {};
const current = () => seen.theme!;

function Probe() {
  const theme = useTheme();
  useEffect(() => { seen.theme = theme; }, [theme]);
  return null;
}

function mount() {
  mounted = createRoot(document.createElement('div'));
  act(() => mounted.render(<ThemeProvider><Probe /></ThemeProvider>));
}

describe('Dark classic theme', () => {
  beforeEach(() => {
    localStorage.clear();
    root.className = '';
  });
  afterEach(() => act(() => mounted?.unmount()));

  it('is Dark with its own colors on top, and leaves nothing behind', () => {
    localStorage.setItem('nebulis-theme', 'dark-classic');
    mount();
    expect(current().theme).toBe('dark-classic');
    expect(current().isDark).toBe(true);
    expect([...root.classList]).toEqual(expect.arrayContaining(['dark', 'dark-classic', 'dark-base']));

    act(() => current().setTheme('dark'));
    expect(root.classList.contains('dark')).toBe(true);
    expect(root.classList.contains('dark-classic')).toBe(false);

    act(() => current().setTheme('dark-classic'));
    act(() => current().setTheme('light'));
    expect([...root.classList]).toEqual(['light']);
  });

  it('keeps anyone who had Dark before the grays on the navy', () => {
    localStorage.setItem('nebulis-theme', 'dark');
    mount();
    expect(current().theme).toBe('dark-classic');
  });

  it('keeps them on it in a new browser, once the account settings arrive', () => {
    mount();
    expect(current().theme).toBe('dark');
    localStorage.setItem('nebulis-theme', 'dark'); // what hydrateUiSettings writes from the server
    act(() => { window.dispatchEvent(new CustomEvent(UI_SETTINGS_HYDRATED_EVENT)); });
    expect(current().theme).toBe('dark-classic');
  });

  it('gives a new install the gray Dark, and remembers it when chosen', () => {
    mount();
    expect(current().theme).toBe('dark');
    act(() => current().setTheme('dark-classic'));
    act(() => current().setTheme('dark'));
    act(() => mounted.unmount());
    mount();
    expect(current().theme).toBe('dark');
  });

  it('reads back every theme it saves', () => {
    for (const { id } of THEME_OPTIONS) expect(themeFromSaved(themeToSaved(id))).toBe(id);
    expect(themeFromSaved('purple')).toBeNull();
  });

  it('draws the nebula backdrop, as Dark does', () => {
    mount();
    act(() => { current().setNebulaBackdrop(true); current().setTheme('dark-classic'); });
    expect(current().showNebulaBackdrop).toBe(true);
    act(() => current().setTheme('space'));
    expect(current().showNebulaBackdrop).toBe(false);
  });

  it('comes after .dark in the stylesheet, or Dark would win', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../../src/index.css'), 'utf8');
    expect(css.indexOf('\n.dark-classic {')).toBeGreaterThan(css.indexOf('\n.dark {'));
  });
});
