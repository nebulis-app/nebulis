// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { NumberField, SettingRow, Switch } from '../../src/components/telescopeControl/ops/settingsKit';
import { commitNumber } from '../../src/components/telescopeControl/ops/helpers';

const html = (node: React.ReactElement) => renderToStaticMarkup(node);

describe('Switch', () => {
  it('is amber when on and plain when off', () => {
    const on = html(<Switch isDark checked onChange={() => undefined} label="Heater" />);
    expect(on).toContain('role="switch"');
    expect(on).toContain('aria-checked="true"');
    expect(on).toContain('bg-accent-500');
    const off = html(<Switch isDark checked={false} onChange={() => undefined} label="Heater" />);
    expect(off).toContain('aria-checked="false"');
    expect(off).not.toContain('bg-accent-500');
  });

  it('can be disabled', () => {
    expect(html(<Switch isDark checked={false} disabled onChange={() => undefined} label="Heater" />)).toContain('disabled=""');
  });
});

describe('NumberField', () => {
  it('carries its range, label, value, unit and helper text', () => {
    const markup = html(<NumberField isDark label="Look ahead" value={30} min={3} max={45} unit="min" helper="(5.4°F)" onCommit={() => undefined} />);
    expect(markup).toMatch(/min="3"[^>]*max="45"[^>]*aria-label="Look ahead"[^>]*value="30"/);
    expect(markup).toContain('>min<');
    expect(markup).toContain('(5.4°F)');
  });

  it('can be disabled for a viewer', () => {
    expect(html(<NumberField isDark label="Retries" value={3} min={0} max={8} disabled onCommit={() => undefined} />)).toContain('disabled=""');
  });
});

describe('SettingRow', () => {
  it('shows an info mark only when there is a hint', () => {
    expect(html(<SettingRow isDark label="Retries" hint="Extra tries"><span>x</span></SettingRow>)).toContain('<svg');
    const plain = html(<SettingRow isDark label="Retries"><span>x</span></SettingRow>);
    expect(plain).toContain('Retries');
    expect(plain).not.toContain('<svg');
  });
});

describe('commitNumber', () => {
  it('commits a changed integer inside the range, clamps one outside it, and ignores the rest', () => {
    expect(commitNumber('9', 5, 3, 45)).toBe(9);
    expect(commitNumber('99', 5, 3, 45)).toBe(45);
    expect(commitNumber('1', 5, 3, 45)).toBe(3);
    expect(commitNumber('4.5', 5, 3, 45)).toBeNull();
    expect(commitNumber('5', 5, 3, 45)).toBeNull();
    expect(commitNumber('', 5, 3, 45)).toBeNull();
    expect(commitNumber('abc', 5, 3, 45)).toBeNull();
  });
});

describe('NumberField typing', () => {
  const mount = (value: number, onCommit: (n: number) => void, disabled = false) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const render = (v: number, d: boolean) => act(() => root.render(<NumberField isDark label="Look ahead" value={v} min={3} max={45} unit="min" disabled={d} onCommit={onCommit} />));
    render(value, disabled);
    const input = () => host.querySelector('input') as HTMLInputElement;
    const type = (text: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input(), text);
      input().dispatchEvent(new Event('input', { bubbles: true }));
    });
    const key = (k: string) => act(() => { input().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })); });
    const blur = () => act(() => { input().dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
    return { input, type, key, blur, render };
  };

  it('commits a clamped number on Enter, and puts the saved number back on Escape', () => {
    const onCommit = vi.fn();
    const f = mount(30, onCommit);
    f.type('99');
    f.key('Enter');
    expect(onCommit).toHaveBeenCalledWith(45);
    onCommit.mockClear();
    // The save finishes without the number changing (it was refused), so the saved 30 is what shows again.
    f.render(30, true);
    f.render(30, false);
    f.type('12');
    f.key('Escape');
    f.blur();
    expect(onCommit).not.toHaveBeenCalled();
    expect(f.input().value).toBe('30');
  });

  it('keeps showing what was typed while the save is on its way, then the saved number if it never lands', () => {
    const f = mount(30, () => undefined);
    f.type('12');
    f.key('Enter');
    expect(f.input().value).toBe('12');
    f.render(30, true);
    f.render(30, false);
    expect(f.input().value).toBe('30');
  });
});
