import { useEffect, useState } from 'react';
import type { Recipe } from '../../lib/api/imageEdits';
import { same } from './compare';
import { isTypingInto } from './typing';

interface History { past: Recipe[]; present: Recipe; future: Recipe[] }

/** Enough to walk back through a long sitting; a recipe is a few hundred bytes. */
const MOST = 100;

/**
 * Undo and redo for the processing page. A step is what the recipe settled to, so a slider drag is one step and not dozens.
 * While `busy` (Auto process adding its steps one by one) nothing is recorded, which makes the whole run one step too.
 */
export function useRecipeHistory(recipe: Recipe, settled: Recipe, busy: boolean, apply: (recipe: Recipe) => void) {
  const [history, setHistory] = useState<History>({ past: [], present: recipe, future: [] });

  // Set while rendering, not in an effect, so the buttons never show a state one step old.
  if (!busy && settled === recipe && settled !== history.present) {
    setHistory(same(settled, history.present)
      ? { ...history, present: settled }
      : { past: [...history.past, history.present].slice(-MOST), present: settled, future: [] });
  }

  const pending = !same(recipe, history.present);
  const canUndo = !busy && (pending || history.past.length > 0);
  const canRedo = !busy && !pending && history.future.length > 0;

  const undo = () => {
    if (!canUndo) return;
    // A change still on its way in is a step of its own: it goes first.
    const past = pending ? history.past : history.past.slice(0, -1);
    const present = pending ? history.present : history.past[history.past.length - 1];
    setHistory({ past, present, future: pending ? [recipe] : [recipe, ...history.future] });
    apply(present);
  };
  const redo = () => {
    if (!canRedo) return;
    const [present, ...future] = history.future;
    setHistory({ past: [...history.past, history.present], present, future });
    apply(present);
  };

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || isTypingInto(e.target)) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && !(key === 'y' && e.ctrlKey)) return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) redo(); else undo();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  });

  return { canUndo, canRedo, undo, redo };
}
