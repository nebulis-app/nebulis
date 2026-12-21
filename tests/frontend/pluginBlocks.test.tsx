// @vitest-environment jsdom
/**
 * Plugin panels (jjmartres/nebulis#7): whatever a plugin sends is drawn as text in React elements. A hostile string
 * never becomes markup, a script link never becomes a link, and an image never loads from outside Nebulis.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '../../src/hooks/useTheme';
import { PluginBlocks } from '../../src/components/plugins/PluginBlocks';
import type { PluginBlock } from '../../src/lib/api/pluginUi';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function draw(blocks: PluginBlock[]): HTMLDivElement {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => { root!.render(<MemoryRouter><ThemeProvider><PluginBlocks blocks={blocks} /></ThemeProvider></MemoryRouter>); });
  return host;
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('PluginBlocks', () => {
  it('draws the seven block types', () => {
    const el = draw([
      { type: 'markdown', text: 'A **good** night\n\n- one\n- two' },
      { type: 'keyValue', items: [{ key: 'Frames', value: 120 }, { key: 'Guided', value: true }, { key: 'Clouds', value: null }] },
      { type: 'list', items: ['M31', 'M33'], ordered: true },
      { type: 'table', columns: ['Filter', 'Frames'], rows: [['Ha', 40], ['OIII', 38]] },
      { type: 'image', src: '/api/plugins/x/image?path=%2Fa.png', alt: 'Chart', caption: 'HFR' },
      { type: 'link', label: 'Docs', href: 'https://example.dev' },
      { type: 'card', title: 'More', blocks: [{ type: 'link', label: 'Planner', href: '/planner' }] },
    ]);
    expect(el.querySelector('strong')?.textContent).toBe('good');
    expect([...el.querySelectorAll('ul li')].map(li => li.textContent)).toEqual(['one', 'two']);
    expect([...el.querySelectorAll('dd')].map(d => d.textContent)).toEqual(['120', '✓', '—']);
    expect(el.querySelectorAll('ol li')).toHaveLength(2);
    expect([...el.querySelectorAll('td')].map(td => td.textContent)).toEqual(['Ha', '40', 'OIII', '38']);
    expect(el.querySelector('img')?.getAttribute('src')).toBe('/api/plugins/x/image?path=%2Fa.png');
    const external = el.querySelector('a[href="https://example.dev"]')!;
    expect(external.getAttribute('target')).toBe('_blank');
    expect(external.getAttribute('rel')).toContain('noopener');
    expect(el.querySelector('a[href="/planner"]')?.getAttribute('target')).toBeNull();
    expect(el.querySelector('h4')?.textContent).toBe('More');
  });

  it('shows HTML sent as text as text', () => {
    const el = draw([
      { type: 'markdown', text: '<script>alert(1)</script><img src=x onerror="alert(1)"> **<b>bold</b>**' },
      { type: 'keyValue', items: [{ key: '<i>k</i>', value: '<svg onload=alert(1)>' }] },
      { type: 'table', columns: ['<th>'], rows: [['<iframe src="https://evil.example">']] },
    ]);
    expect(el.querySelector('script, iframe, svg, b, i, img')).toBeNull();
    expect(el.textContent).toContain('<script>alert(1)</script>');
    expect(el.textContent).toContain('<iframe src="https://evil.example">');
  });

  it('never makes a link of a script or data address, nor loads an outside image', () => {
    const el = draw([
      { type: 'markdown', text: '[click](javascript:alert(1)) [data](data:text/html,x) [proto](//evil.example)' },
      { type: 'link', label: 'bad', href: 'javascript:alert(1)' },
      { type: 'image', src: 'https://evil.example/x.png', alt: 'x' },
    ]);
    expect(el.querySelectorAll('a')).toHaveLength(0);
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('click');
    expect(el.textContent).toContain('bad');
  });
});
