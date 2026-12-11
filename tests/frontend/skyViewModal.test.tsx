// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeAll } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '../../src/i18n';
import { SkyViewModal } from '../../src/components/telescopeControl/SkyViewModal';

beforeAll(async () => { await i18n.changeLanguage('en'); });
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; });

const site = { name: 'Franklin', latitude: 35.925, longitude: -86.869, timezone: 'America/Chicago' };
const scope = { ra: 14.35, dec: 2.9, fovW: 1.28, fovH: 0.73, portrait: true };

function click(label: string) {
  const button = [...document.querySelectorAll('button')].find(b => b.textContent?.includes(label));
  if (!button) throw new Error(`no button: ${label}`);
  act(() => { button.click(); });
}

function open() {
  const onUseTarget = vi.fn();
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  act(() => { root?.render(<SkyViewModal isDark site={site} target={null} scope={scope} onClose={() => {}} onUseTarget={onUseTarget} />); });
  const frame = document.querySelector('iframe') as HTMLIFrameElement;
  const send = (data: object) => act(() => { window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow })); });
  return { onUseTarget, send, goTo: () => click('Go to') };
}

describe('SkyViewModal Go to', () => {
  it('sends a searched planet as that planet', () => {
    const { onUseTarget, send, goTo } = open();
    send({ type: 'nebulis-sky-pick', body: 'jupiter', ra: 9.5, dec: 15.2 });
    send({ type: 'nebulis-sky-field', ra: 9.5, dec: 15.2 });
    goTo();
    expect(onUseTarget).toHaveBeenCalledWith({ ra: 9.5, dec: 15.2, name: 'Jupiter', solarBody: 'jupiter' });
  });

  it('forgets the planet once the frame is dragged elsewhere', () => {
    const { onUseTarget, send, goTo } = open();
    send({ type: 'nebulis-sky-pick', body: 'jupiter', ra: 9.5, dec: 15.2 });
    send({ type: 'nebulis-sky-field', ra: 12.6, dec: -11.6 });
    goTo();
    expect(onUseTarget).toHaveBeenCalledWith({ ra: 12.6, dec: -11.6, name: null });
  });

  it('sends a planet clicked in the sky as that planet', () => {
    const { onUseTarget, send } = open();
    send({ type: 'nebulis-sky-state', utc: 61384.4, az: 90, alt: 30, fov: 4, selected: 'Saturn', selectedRa: 0.4, selectedDec: 1.1, selectedType: 'Pla' });
    click('Saturn');
    expect(onUseTarget).toHaveBeenCalledWith({ ra: 0.4, dec: 1.1, name: 'Saturn', solarBody: 'saturn' });
  });
});
