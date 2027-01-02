/** Why an object is where it is in the list. Keys and numbers only: each app words them itself. */
import { fillRatio } from './fit.js';
import { skyClassOf } from './goodHours.js';
import type { ScoreInput } from './score.js';
import type { BestReason, ScoredTarget } from './types.js';

const MAX_REASONS = 3;
/** Where the frame badge (classifyFit) starts calling an object tiny: 15% of a 9:16 frame's short side. */
const TINY = 0.084;

/** The hours come first, then the frame, then the Moon. "Brightness unknown" is a warning, so it is never the one cut. */
export function reasonsFor(r: Omit<ScoredTarget, 'reasons'>, i: ScoreInput): BestReason[] {
  const out: BestReason[] = [];
  if (r.finished) out.push({ key: 'finished' });
  else if (i.goal) out.push({ key: 'goalLeft', hours: r.leftHours, goal: r.neededHours });
  else {
    out.push({ key: 'goodHours', hours: r.goodHours, need: r.neededHours });
    if (r.leftHours < r.neededHours - 0.25) out.push({ key: 'leftToDo', hours: r.leftHours });
  }

  const ratio = fillRatio(i.entry.majorAxisArcmin, i.fov);
  if (ratio !== null) out.push({ key: ratio < TINY ? 'tinyInFrame' : ratio > 1 ? 'needsMosaic' : ratio > 0.65 ? 'tightFrame' : 'fillsFrame' });

  const { goodHours, darkHours } = i.sky;
  if (!i.grid.samples.some(s => s.moonAlt > 0 && s.illumination > 0)) out.push({ key: 'moonDown' });
  else if (skyClassOf(i.entry.type) === 'glow' && i.narrowband && goodHours >= 0.8 * darkHours) out.push({ key: 'filterHandlesMoon' });
  else {
    const percent = darkHours > 0 ? Math.round(100 * (1 - goodHours / darkHours)) : 0;
    if (percent >= 5) out.push({ key: 'moonCosts', percent });
  }
  if (r.parts.tonight >= 0.9) out.push({ key: 'nearBestOfYear' });

  if (r.brightnessKnown) return out.slice(0, MAX_REASONS);
  return [...out.slice(0, MAX_REASONS - 1), { key: 'brightnessUnknown' }];
}
