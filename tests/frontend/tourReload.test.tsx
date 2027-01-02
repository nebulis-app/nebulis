// @vitest-environment jsdom
// A reload drops the tour's state, so stop() never runs. The next load has to take the demo back out.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const plant = vi.fn();
const purge = vi.fn();
vi.mock('../../src/lib/api/library', () => ({
  plantTourSampleObject: () => plant(),
  purgeTourSampleObject: () => purge(),
  getLibraryObjects: () => Promise.resolve([]),
}));

import { TourProvider, useTour } from '../../src/components/tour/TourProvider';

function Buttons() {
  const { start, stop } = useTour();
  return (<><button onClick={start}>start</button><button onClick={stop}>stop</button></>);
}

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const mounted: { root: Root; host: HTMLElement }[] = [];

/** Open the app. The returned function reloads it, which drops all React state. */
function load() {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  act(() => root.render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><TourProvider><Buttons /></TourProvider></MemoryRouter>
    </QueryClientProvider>,
  ));
  mounted.push({ root, host });
}
function cleanup() {
  for (const { root, host } of mounted.splice(0)) { act(() => root.unmount()); host.remove(); }
}
const click = (label: string) => act(async () => {
  [...document.querySelectorAll('button')].find(b => b.textContent === label)!.click();
});

beforeEach(() => {
  localStorage.clear();
  plant.mockReset().mockResolvedValue({ object: true, location: true });
  purge.mockReset().mockResolvedValue({ object: true, location: true });
});
afterEach(cleanup);

describe('a tour interrupted by a reload', () => {
  it('removes the demo on the next load', async () => {
    load();
    await click('start');
    cleanup(); // the reload
    load();
    await vi.waitFor(() => expect(purge).toHaveBeenCalledTimes(1));
  });

  it('asks nothing of the server when no tour was running', () => {
    load();
    expect(purge).not.toHaveBeenCalled();
  });

  it('does not purge again after a tour that ended normally', async () => {
    load();
    await click('start');
    await click('stop');
    await vi.waitFor(() => expect(purge).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    cleanup();
    load();
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it('tries again on a later load when the purge fails', async () => {
    load();
    await click('start');
    cleanup();
    purge.mockRejectedValueOnce(new Error('offline'));
    load();
    await vi.waitFor(() => expect(purge).toHaveBeenCalledTimes(1));
    cleanup();
    load();
    await vi.waitFor(() => expect(purge).toHaveBeenCalledTimes(2));
  });
});
