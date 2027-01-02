// @vitest-environment jsdom
import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { useRecipeHistory } from '../../src/components/processing/useRecipeHistory';
import { plainAdjust, untouched } from '../../src/components/processing/compare';
import type { ImageEdit, Recipe } from '../../src/lib/api/imageEdits';

const plain = untouched({ linear: true } as ImageEdit, null);
const bright = (brightness: number): Recipe => ({ ...plain, adjust: { ...plain.adjust, brightness } });

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The page in small: a recipe, the one it settles to, and the history that watches both. */
function usePage(first: Recipe, busy: boolean) {
  const [recipe, setRecipe] = useState(first);
  const [settled, setSettled] = useState(first);
  return { recipe, setRecipe, setSettled, history: useRecipeHistory(recipe, settled, busy, setRecipe) };
}

function setup(first = plain) {
  const result = {} as { current: ReturnType<typeof usePage> };
  const keep = (page: ReturnType<typeof usePage>) => { result.current = page; };
  function Page({ busy }: { busy: boolean }) {
    keep(usePage(first, busy));
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const rerender = ({ busy }: { busy: boolean }) => act(() => root.render(createElement(Page, { busy })));
  rerender({ busy: false });
  return { result, rerender };
}
type Hook = ReturnType<typeof setup>['result'];
const change = (result: Hook, next: Recipe) => act(() => { result.current.setRecipe(next); });
const rest = (result: Hook) => act(() => { result.current.setSettled(result.current.recipe); });

describe('undo and redo on the processing page', () => {
  it('has nothing to undo or redo when a picture opens', () => {
    const { result } = setup();
    expect(result.current.history.canUndo).toBe(false);
    expect(result.current.history.canRedo).toBe(false);
  });

  it('takes a whole slider drag back in one step, and redoes it', () => {
    const { result } = setup();
    for (const v of [0.1, 0.2, 0.3]) change(result, bright(v));
    rest(result);
    act(() => result.current.history.undo());
    expect(result.current.recipe).toEqual(plain);
    rest(result);
    expect(result.current.history.canUndo).toBe(false);
    act(() => result.current.history.redo());
    expect(result.current.recipe).toEqual(bright(0.3));
  });

  it('takes back a change that has not settled yet', () => {
    const { result } = setup();
    change(result, bright(0.4));
    act(() => result.current.history.undo());
    expect(result.current.recipe).toEqual(plain);
    rest(result);
    act(() => result.current.history.redo());
    expect(result.current.recipe).toEqual(bright(0.4));
  });

  it('goes back through several steps, and a new change ends the redo', () => {
    const { result } = setup();
    for (const v of [0.1, 0.2]) { change(result, bright(v)); rest(result); }
    act(() => result.current.history.undo());
    expect(result.current.recipe).toEqual(bright(0.1));
    rest(result);
    change(result, bright(0.9));
    rest(result);
    expect(result.current.history.canRedo).toBe(false);
    act(() => result.current.history.undo());
    expect(result.current.recipe).toEqual(bright(0.1));
  });

  it('counts a whole Auto process as one step, and offers nothing while it runs', () => {
    const { result, rerender } = setup();
    rerender({ busy: true });
    for (const v of [0.1, 0.2, 0.3]) { change(result, bright(v)); rest(result); }
    expect(result.current.history.canUndo).toBe(false);
    rerender({ busy: false });
    act(() => result.current.history.undo());
    expect(result.current.recipe).toEqual(plain);
  });

  it('does not count the same settings with their fields in another order', () => {
    // Auto process on a reopened picture builds what the server sent back, but not in the server's order.
    const reversed = (v: unknown): unknown => (v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reversed(x)])) : v);
    const { result } = setup(bright(0.2));
    const again = reversed(bright(0.2)) as Recipe;
    expect(JSON.stringify(again)).not.toBe(JSON.stringify(bright(0.2)));
    change(result, again);
    rest(result);
    expect(result.current.history.canUndo).toBe(false);
  });

  it('does not count a change that ends where it began', () => {
    const { result } = setup();
    change(result, bright(0));
    rest(result);
    expect(result.current.history.canUndo).toBe(false);
  });
});

describe('what Reset goes back to', () => {
  it('is the plain stack: no crop and every step off, local contrast included', () => {
    expect(plain).toMatchObject({ crop: null, background: null, color: null, stars: null, sharpen: null, denoise: null });
    expect(plain.adjust).toEqual(plainAdjust);
    expect(plainAdjust.localContrast).toBe(0);
  });
});
