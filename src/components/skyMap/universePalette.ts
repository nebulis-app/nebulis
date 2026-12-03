/**
 * Colors of the Universe view. Like the dome, it is a night sky whatever the app theme; night mode is red only, so
 * the screen at the telescope keeps the eyes dark-adapted.
 */
import type { SkyDomeStatus } from '../../lib/api/catalog';

export interface UniversePalette {
  background: string;
  /** Galaxy star colors as r, g, b: cool (arms) and warm (bulge). */
  cool: [number, number, number];
  warm: [number, number, number];
  ring: string;
  ringLabel: string;
  armLabel: string;
  orbit: string;
  center: string;
  sun: string;
  line: string;
  label: string;
  labelMuted: string;
  status: Record<SkyDomeStatus, string>;
  selected: string;
}

const DAY: UniversePalette = {
  background: '#05070f',
  cool: [176, 190, 255],
  warm: [255, 214, 160],
  ring: 'rgba(148,163,184,0.22)',
  ringLabel: 'rgba(203,213,225,0.7)',
  armLabel: 'rgba(165,180,210,0.75)',
  orbit: 'rgba(148,163,184,0.28)',
  center: 'rgba(255,255,255,0.9)',
  sun: '#fde68a',
  line: 'rgba(242,196,109,0.35)',
  label: 'rgba(241,245,249,0.95)',
  labelMuted: 'rgba(148,163,184,0.85)',
  status: { imaged: '#f2c46d', wishlist: '#f0a3c0', catalog: 'rgba(167,139,250,0.75)' },
  selected: '#ffffff',
};

const NIGHT: UniversePalette = {
  background: '#000000',
  cool: [150, 0, 0],
  warm: [210, 0, 0],
  ring: 'rgba(120,0,0,0.35)',
  ringLabel: 'rgba(170,0,0,0.8)',
  armLabel: 'rgba(130,0,0,0.7)',
  orbit: 'rgba(120,0,0,0.4)',
  center: 'rgb(220,0,0)',
  sun: 'rgb(255,0,0)',
  line: 'rgba(160,0,0,0.4)',
  label: 'rgba(220,0,0,0.95)',
  labelMuted: 'rgba(150,0,0,0.85)',
  status: { imaged: 'rgb(255,0,0)', wishlist: 'rgb(200,0,0)', catalog: 'rgba(130,0,0,0.8)' },
  selected: 'rgb(255,60,60)',
};

export function universePalette(isNight: boolean): UniversePalette {
  return isNight ? NIGHT : DAY;
}
