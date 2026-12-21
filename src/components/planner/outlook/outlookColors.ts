/**
 * The outlook's one sequential ramp: usable hours, from none to six and more. One hue, light to dark on a light page
 * and dark to light on a dark one, so more hours always stand out from the surface. The night theme keeps to red, to
 * spare dark-adapted eyes.
 *
 * Index 0 is "no usable time"; 1-5 follow hoursBin (outlookRange.ts).
 */
export interface OutlookPalette {
  bins: string[];
  /** Text on a filled cell, by bin: dark on the pale steps, light on the deep ones. */
  ink: string[];
  /** The best-stretch mark and a planned night's dot. */
  best: string;
  planned: string;
}

const LIGHT: OutlookPalette = {
  bins: ['#eef1f5', '#cce3fd', '#84b9f3', '#338ced', '#1b64be', '#0e3d7e'],
  ink: ['#64748b', '#1e293b', '#1e293b', '#ffffff', '#ffffff', '#ffffff'],
  best: '#b45309',
  planned: '#0f172a',
};

const DARK: OutlookPalette = {
  bins: ['#1e2433', '#0e3d7e', '#1757ac', '#2370cd', '#519ced', '#9dc8f7'],
  ink: ['#64748b', '#dbeafe', '#ffffff', '#ffffff', '#0f172a', '#0f172a'],
  best: '#fbbf24',
  planned: '#ffffff',
};

const NIGHT: OutlookPalette = {
  bins: ['#1a0f0f', '#3f0d0d', '#6b1414', '#991b1b', '#dc2626', '#f87171'],
  ink: ['#7f1d1d', '#fca5a5', '#fecaca', '#fee2e2', '#1a0505', '#1a0505'],
  best: '#fca5a5',
  planned: '#fee2e2',
};

export function outlookPalette(theme: { isDark: boolean; isNight: boolean }): OutlookPalette {
  return theme.isNight ? NIGHT : theme.isDark ? DARK : LIGHT;
}
