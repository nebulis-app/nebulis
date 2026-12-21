import sharp from 'sharp';
import { sampleMedian } from '../liveStack/render.js';
import { RtspFrameReader } from '../liveStack/rtspFrames.js';
import { dwarfHost } from './service.js';

/**
 * What a DWARF's cameras see right now, the picture its own app shows in live view. Each camera streams H.265 over RTSP on port 554
 * (1920 x 1080; checked on a DWARF 3, firmware 1.5.5.1, 2026-12-16), both at once, while the DWARFLAB app is open too. The telephoto is
 * the imaging camera; the wide angle is the finder.
 */
export const DWARF_CAMERAS = ['tele', 'wide'] as const;
export type DwarfCamera = (typeof DWARF_CAMERAS)[number];

export const DWARF_RTSP_PORT = 554;
export const dwarfRtspUrl = (host: string, camera: DwarfCamera): string =>
  `rtsp://${host}:${DWARF_RTSP_PORT}/${camera === 'wide' ? 'ch1' : 'ch0'}/stream0`;

/** One reader per stream. A reader nobody asks for stops itself after a while (RtspFrameReader), so leaving the page frees the stream. */
const readers = new Map<string, RtspFrameReader>();

export interface DwarfLiveFrame {
  jpeg: Buffer | null;
  /** Why there is no picture, when the stream failed; null while it is starting or frames arrive. */
  error: string | null;
}

export function latestDwarfFrame(telescopeId: string, camera: DwarfCamera): DwarfLiveFrame {
  const url = dwarfRtspUrl(dwarfHost(telescopeId), camera);
  let reader = readers.get(url);
  if (!reader) { reader = new RtspFrameReader(url, DWARF_SILENCE_MS); readers.set(url, reader); }
  const jpeg = reader.latest();
  return { jpeg, error: jpeg ? null : reader.error };
}

/**
 * How long a DWARF's video may stay silent: while it shoots, the telephoto stream sends one picture per exposure (up to 120 s on
 * a DWARF 3), and a stream dropped mid-capture cannot be opened again until the capture ends (DWARF 3, 30 s frames, 2026-12-21).
 */
const DWARF_SILENCE_MS = 180_000;
/** Width the stretched picture is drawn at: plenty for the page, and a third of the pixels of the 1920-wide video to stretch. */
const STRETCHED_WIDTH = 1280;
/** How hard the telephoto picture is stretched; the wide-angle camera sees the surroundings and is never stretched. */
export const DWARF_STRETCHES = ['soft', 'medium', 'strong'] as const;
export type DwarfStretch = (typeof DWARF_STRETCHES)[number];
/**
 * The asinh curve's strength per level. An asinh stretch lifts the faint sky and halo and bends gently toward white, so the core
 * and the stars keep their shape: an autostretch to a set sky gray (as for a Seestar) blew them out and made the night sky of the
 * 8-bit video look hard and noisy. Tried by tomansi on the DWARF 3, 2026-12-21: 8 was fine and 20 already too much, so 8 is the
 middle level.
 */
const ASINH_STRENGTH: Record<DwarfStretch, number> = { soft: 4, medium: 8, strong: 13 };
/** Share of the sky level kept under the stretch, so the background lands on a dark gray instead of flat black. */
const SKY_KEPT = 0.25;
/** How much of each pixel's own color is kept around the stretched brightness: the video's noise is mostly color. */
const COLOR_KEPT = 0.3;
/** The last picture stretched per stream and level, so the twice-a-second asks between two new frames cost nothing. */
const stretched = new Map<string, { source: Buffer; out: Promise<Buffer> }>();

/**
 * The telephoto picture stretched, as the DWARFLAB app shows its stack: the video itself is the frame as shot, nearly black at
 * night. A 3 x 3 median first takes off the speckle and keeps the stars; the sky is then taken off down to a quarter of its
 * level, and one asinh curve of the brightness, up to the brightest pixel, serves the three channels with their color turned down.
 */
export function stretchDwarfFrame(key: string, jpeg: Buffer, level: DwarfStretch): Promise<Buffer> {
  const cacheKey = `${key}:${level}`;
  const cached = stretched.get(cacheKey);
  if (cached && cached.source === jpeg) return cached.out;
  const out = (async () => {
    const { data, info } = await sharp(jpeg).resize({ width: STRETCHED_WIDTH, withoutEnlargement: true }).median(3).removeAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    const n = info.width * info.height;
    const step = info.channels;
    const planes = [0, 1, 2].map(() => new Float32Array(n));
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) planes[c][i] = data[i * step + (step >= 3 ? c : 0)];
    let skyMean = 0;
    for (const plane of planes) {
      const sky = sampleMedian(plane);
      skyMean += sky / 3;
      for (let i = 0; i < n; i++) plane[i] -= sky;
    }
    const pedestal = SKY_KEPT * skyMean;
    const lum = new Float32Array(n);
    let top = 1;
    for (let i = 0; i < n; i++) {
      lum[i] = (planes[0][i] + planes[1][i] + planes[2][i]) / 3;
      if (lum[i] > top) top = lum[i];
    }
    const b = ASINH_STRENGTH[level];
    const norm = Math.asinh(b);
    const curve = (x: number) => Math.asinh((b * Math.max(0, x + pedestal)) / (top + pedestal)) / norm;
    const rgb = Buffer.alloc(n * 3);
    for (let i = 0; i < n; i++) {
      const l = curve(lum[i]);
      for (let c = 0; c < 3; c++) {
        const v = l + (curve(planes[c][i]) - l) * COLOR_KEPT;
        rgb[i * 3 + c] = Math.max(0, Math.min(255, Math.round(v * 255)));
      }
    }
    return sharp(rgb, { raw: { width: info.width, height: info.height, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
  })();
  stretched.set(cacheKey, { source: jpeg, out });
  out.catch(() => { if (stretched.get(cacheKey)?.out === out) stretched.delete(cacheKey); });
  return out;
}

/** The newest picture; the telephoto one stretched when a level is given. The wide-angle picture is always as shot. */
export async function dwarfLiveFrame(telescopeId: string, camera: DwarfCamera, stretch: DwarfStretch | null): Promise<DwarfLiveFrame> {
  const frame = latestDwarfFrame(telescopeId, camera);
  if (!stretch || camera !== 'tele' || !frame.jpeg) return frame;
  return { jpeg: await stretchDwarfFrame(`${telescopeId}:${camera}`, frame.jpeg, stretch), error: null };
}
