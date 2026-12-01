// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi, beforeAll } from 'vitest';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '../../src/i18n';
import { TimeZonePicker } from '../../src/components/ui/TimeZonePicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('../../src/hooks/useTheme', () => ({ useTheme: () => ({ isDark: true }) }));

let root: Root | null = null;
let container: HTMLElement | null = null;

beforeAll(() => { Element.prototype.scrollIntoView = () => {}; });
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
});

function render(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(node));
}

const all = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const trigger = () => document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
const list = () => document.querySelector('[role="listbox"]');
const search = () => document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
const options = () => all('[role="option"]');
const option = (starts: string) => options().find(o => o.textContent!.startsWith(starts))!;
const open = () => act(() => trigger().click());
const press = (key: string) => act(() => { search().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); });
const type = (text: string) => act(() => {
  // React tracks the value itself, so it has to be set through the element's own setter.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), text);
  search().dispatchEvent(new Event('input', { bubbles: true }));
});

function Harness({ initial = 'America/Chicago', onChange }: { initial?: string; onChange?: (z: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <TimeZonePicker label="Schedules run in" value={value} onChange={z => { setValue(z); onChange?.(z); }} />
  );
}

describe('TimeZonePicker', () => {
  it('shows the zone and its offset, and says so to a screen reader', () => {
    render(<Harness />);
    expect(trigger().textContent).toMatch(/America\/Chicago.*UTC−[56]/);
    expect(trigger().getAttribute('aria-label')).toMatch(/America\/Chicago/);
    expect(list()).toBeNull();
  });

  it('opens on the chosen row and picks another by searching', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    expect(document.querySelector('[role="option"][aria-selected="true"]')!.textContent).toContain('America/Chicago');
    type('paris');
    expect(options()).toHaveLength(1);
    press('Enter');
    expect(onChange).toHaveBeenCalledWith('Europe/Paris');
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('moves with the arrows and closes on Escape without changing anything', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    type('europe');
    const first = search().getAttribute('aria-activedescendant');
    press('ArrowDown');
    expect(search().getAttribute('aria-activedescendant')).not.toBe(first);
    press('Escape');
    expect(list()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger());
  });

  it('Escape closes only the list, not the dialog around it', () => {
    const outer = vi.fn();
    render(<div onKeyDown={outer}><Harness /></div>);
    open();
    press('Escape');
    expect(outer).not.toHaveBeenCalled();
  });

  it('offers UTC, and can go back to not chosen', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    open();
    expect(option('UTC')).toBeTruthy();
    act(() => option('Not chosen').click());
    expect(onChange).toHaveBeenCalledWith('');
    expect(trigger().textContent).toContain('Not chosen');
  });

  it('says when nothing matches', () => {
    render(<Harness />);
    open();
    type('zzzz');
    expect(options()).toHaveLength(0);
    expect(document.body.textContent).toContain('No time zone matches');
  });
});
