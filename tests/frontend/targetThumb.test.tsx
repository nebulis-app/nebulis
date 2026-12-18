// @vitest-environment jsdom
import { describe, it, expect, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { TargetThumb } from '../../src/components/home/TargetThumb';
import type { PlannerTarget } from '../../src/lib/api/planner';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; });

function render(target: Partial<PlannerTarget>): HTMLElement {
  const container = document.createElement('div');
  root = createRoot(container);
  act(() => root!.render(<TargetThumb target={target as PlannerTarget} />));
  return container;
}

describe('home target thumbnail', () => {
  it('shows the catalog picture for an object not in the library', () => {
    const img = render({ id: 'M36', majorAxisArcmin: 7.2 }).querySelector('img');
    expect(img?.getAttribute('src')).toMatch(/^\/api\/catalog\/M36\/image\?/);
  });

  it('prefers your own picture of an object you have imaged', () => {
    const img = render({ id: 'M31', libraryObjectId: 'M31' }).querySelector('img');
    expect(img?.getAttribute('src')).toContain('/library/objects/M31/thumbnail');
  });

  it('falls back to the crosshair when the picture cannot be loaded', () => {
    const container = render({ id: 'M36' });
    act(() => { container.querySelector('img')!.dispatchEvent(new Event('error')); });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });
});
