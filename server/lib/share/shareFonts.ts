/**
 * The app's own fonts (Inter, Space Grotesk; SIL OFL 1.1, vendored in src/assets/fonts) for share pages, so a shared
 * page looks like Nebulis without calling a font CDN. In production Vite has copied them into dist/assets under a
 * hashed name; in development they are read from the source folder. Only the files listed here can be asked for.
 */
import fs from 'fs';
import path from 'path';

export const SHARE_FONTS = [
  'inter-latin-400-normal',
  'inter-latin-500-normal',
  'inter-latin-600-normal',
  'inter-latin-ext-400-normal',
  'inter-latin-ext-600-normal',
  'space-grotesk-latin-600-normal',
  'space-grotesk-latin-700-normal',
  'space-grotesk-latin-ext-700-normal',
] as const;
export type ShareFont = (typeof SHARE_FONTS)[number];

export function isShareFont(name: string): name is ShareFont {
  return SHARE_FONTS.some(f => f === name);
}

const found = new Map<ShareFont, string | null>();

/** Where a font file is on disk, or null when the build does not have it. */
export function shareFontPath(name: ShareFont): string | null {
  if (found.has(name)) return found.get(name) ?? null;
  let hit: string | null = null;
  const source = path.resolve(process.cwd(), 'src', 'assets', 'fonts', 'files', `${name}.woff2`);
  if (fs.existsSync(source)) hit = source;
  else {
    const assets = path.resolve(process.cwd(), 'dist', 'assets');
    try {
      // Vite names it `<name>-<hash>.woff2`; the hash part never contains a dash-digit run that could match another weight.
      const file = fs.readdirSync(assets).find(f => f.startsWith(`${name}-`) && f.endsWith('.woff2'));
      if (file) hit = path.join(assets, file);
    } catch { /* no build here */ }
  }
  found.set(name, hit);
  return hit;
}

/** The @font-face rules a share page needs, with each file at `${base}<name>.woff2`. */
export function shareFontFaces(base: string): string {
  const latin = 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
  const ext = 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
  return SHARE_FONTS.map(name => {
    const family = name.startsWith('space-grotesk') ? 'Space Grotesk' : 'Inter';
    const weight = name.match(/-(\d{3})-normal$/)?.[1] ?? '400';
    const range = name.includes('-latin-ext-') ? ext : latin;
    return `@font-face{font-family:'${family}';font-style:normal;font-display:swap;font-weight:${weight};src:url(${base}${name}.woff2) format('woff2');unicode-range:${range}}`;
  }).join('\n');
}
