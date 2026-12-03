/**
 * Colors the sky map paints its canvas with. The night palette is red only (every color has no green or blue
 * light at all), because red-light mode protects the eyes' dark adaptation at the telescope: a single blue-white
 * star would undo it. The other two are a night sky whatever the app theme, as on the planner's finder chart, with
 * the light theme lifted a little so the dome does not read as a black hole in a pale page.
 */
export interface SkyPalette {
  /** Around the dome. */
  outside: string;
  /** The sky at full night, and at sunset (the background follows the Sun between them). */
  skyNight: [number, number, number];
  skyTwilight: [number, number, number];
  ring: string;
  grid: string;
  /** Star color as r, g, b; alpha is set per magnitude. */
  star: [number, number, number];
  line: string;
  constellationName: string;
  ground: string;
  horizonLine: string;
  cardinal: string;
  catalog: string;
  wishlist: string;
  imaged: string;
  label: string;
  fov: string;
  selected: string;
  sun: string;
  /** Moon glare as r, g, b. */
  glare: [number, number, number];
}

const NIGHT: SkyPalette = {
  outside: 'rgb(0,0,0)',
  skyNight: [10, 0, 0],
  skyTwilight: [46, 0, 0],
  ring: 'rgba(150,0,0,0.7)',
  grid: 'rgba(120,0,0,0.35)',
  star: [220, 0, 0],
  line: 'rgba(130,0,0,0.45)',
  constellationName: 'rgba(140,0,0,0.75)',
  ground: 'rgba(28,0,0,0.85)',
  horizonLine: 'rgba(170,0,0,0.85)',
  cardinal: 'rgb(200,0,0)',
  catalog: 'rgba(150,0,0,0.8)',
  wishlist: 'rgb(255,0,0)',
  imaged: 'rgb(230,0,0)',
  label: 'rgba(190,0,0,0.9)',
  fov: 'rgb(210,0,0)',
  selected: 'rgb(255,0,0)',
  sun: 'rgb(255,0,0)',
  glare: [160, 0, 0],
};

const DARK: SkyPalette = {
  outside: '#05070f',
  skyNight: [6, 10, 24],
  skyTwilight: [34, 54, 92],
  ring: 'rgba(148,163,184,0.45)',
  grid: 'rgba(148,163,184,0.16)',
  star: [241, 245, 249],
  line: 'rgba(96,165,250,0.35)',
  constellationName: 'rgba(148,163,184,0.6)',
  ground: 'rgba(10,20,12,0.82)',
  horizonLine: 'rgba(74,222,128,0.7)',
  cardinal: '#86efac',
  catalog: 'rgba(148,163,184,0.7)',
  wishlist: '#f59e0b',
  imaged: '#38bdf8',
  label: 'rgba(226,232,240,0.9)',
  fov: '#34d399',
  selected: '#fbbf24',
  sun: '#fde68a',
  glare: [226, 232, 240],
};

const LIGHT: SkyPalette = {
  ...DARK,
  outside: '#1e293b',
  skyNight: [15, 23, 42],
  skyTwilight: [51, 77, 122],
  ground: 'rgba(20,33,15,0.85)',
};

export function skyPalette(isNight: boolean, isDark: boolean): SkyPalette {
  return isNight ? NIGHT : isDark ? DARK : LIGHT;
}

/** The sky's background for a Sun altitude: night below -18 degrees, twilight blue (or red) at the horizon. */
export function skyBackground(p: SkyPalette, sunAltDeg: number): string {
  const t = Math.max(0, Math.min(1, (sunAltDeg + 18) / 18));
  const mix = (i: number) => Math.round(p.skyNight[i] + (p.skyTwilight[i] - p.skyNight[i]) * t);
  return `rgb(${mix(0)},${mix(1)},${mix(2)})`;
}
