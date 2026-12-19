import { formatNumber } from '../formatLocale';
import type { FrameSetSummary } from '../api/frameAnalysis';
import { queueOf } from './logic';

/** A set's name as a stacking program would show it: filter, exposure, gain, panel. */
export function setTitle(set: FrameSetSummary, t: (key: string, opts?: Record<string, unknown>) => string): string {
  return [
    set.filter ?? t('objectMedia.sets.noFilter'),
    set.exposure,
    set.gain !== null ? t('objectMedia.sets.gain', { gain: formatNumber(set.gain) }) : null,
    set.panel ? t('objectMedia.sets.panel', { panel: set.panel }) : null,
  ].filter(Boolean).join(' · ');
}

/** The queue of a set, counted by the same `queueOf` as a night's: every frame of a set is measured. */
export function setQueue(set: FrameSetSummary) {
  return queueOf({ total: set.frames.length, measured: set.frames.length, pending: 0, graded: true, frames: set.frames });
}
