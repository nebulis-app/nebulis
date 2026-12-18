import type { SlideshowStyle } from '../../types';
import { TOTAL_MS, ZOOM_TOTAL_MS } from './galleryUtils';

export type SlideMotion = 'kenBurns' | 'zoomOut';

/** The two slide layers take turns, so Mix is one style on each. */
export function motionForSlot(style: SlideshowStyle, slot: 0 | 1, reducedMotion: boolean): SlideMotion {
  if (reducedMotion || style === 'kenBurns') return 'kenBurns';
  if (style === 'zoomOut') return 'zoomOut';
  return slot === 0 ? 'kenBurns' : 'zoomOut';
}

/** How long a slide is up before the next one starts fading in. */
export function slideDurationMs(motion: SlideMotion): number {
  return motion === 'zoomOut' ? ZOOM_TOTAL_MS : TOTAL_MS;
}
