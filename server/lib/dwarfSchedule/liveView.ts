import sharp from 'sharp';
import { sampleMedian } from '../liveStack/render.js';
import { applyStretch, computeAutoStretch } from '../mtfStretch.js';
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
/** Width the brightened picture is drawn at: plenty for the page, and a third of the pixels of the 1920-wide video to stretch. */
const BRIGHTENED_WIDTH = 1280;
/**
 * Where the sky lands, on a 0 to 1 scale. Lower than a Seestar's 15%: the video is 8-bit, so its night sky holds only a few gray
 * levels, and a brighter sky shows them as colored blocks (checked on a DWARF 3 at 0.5 s and 10 s, 2026-12-21).
 */
const SKY_TARGET = 0.08;
/** How much of each pixel's own color is kept around the stretched brightness: the video's noise is mostly color. */
const COLOR_KEPT = 0.3;
/** The last picture brightened per stream, so the twice-a-second asks between two new frames cost nothing. */
const brightened = new Map<string, { source: Buffer; out: Promise<Buffer> }>();

/**
 * The picture with its sky taken off and stretched, as the DWARFLAB app shows its stack: the video itself is the frame as shot,
 * nearly black at night. A 3 x 3 median first takes off the speckle and keeps the stars; one autostretch (mtfStretch, as for a
 * Seestar's live stack) of the brightness then serves the three channels, with their color turned down so the noise stays gray.
 */
export function brightenDwarfFrame(key: string, jpeg: Buffer): Promise<Buffer> {
  const cached = brightened.get(key);
  if (cached && cached.source === jpeg) return cached.out;
  const out = (async () => {
    const { data, info } = await sharp(jpeg).resize({ width: BRIGHTENED_WIDTH, withoutEnlargement: true }).median(3).removeAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    const n = info.width * info.height;
    const step = info.channels;
    const planes = [0, 1, 2].map(() => new Float32Array(n));
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) planes[c][i] = data[i * step + (step >= 3 ? c : 0)];
    for (const plane of planes) {
      const sky = sampleMedian(plane);
      for (let i = 0; i < n; i++) plane[i] -= sky;
    }
    const lum = new Float32Array(n);
    for (let i = 0; i < n; i++) lum[i] = (planes[0][i] + planes[1][i] + planes[2][i]) / 3;
    const stretch = computeAutoStretch(lum, 8, SKY_TARGET);
    const rgb = Buffer.alloc(n * 3);
    for (let i = 0; i < n; i++) {
      const l = applyStretch(lum[i], stretch);
      for (let c = 0; c < 3; c++) {
        const v = l + (applyStretch(planes[c][i], stretch) - l) * COLOR_KEPT;
        rgb[i * 3 + c] = Math.max(0, Math.min(255, Math.round(v * 255)));
      }
    }
    return sharp(rgb, { raw: { width: info.width, height: info.height, channels: 3 } }).jpeg({ quality: 85 }).toBuffer();
  })();
  brightened.set(key, { source: jpeg, out });
  out.catch(() => { if (brightened.get(key)?.out === out) brightened.delete(key); });
  return out;
}

/** The newest picture, brightened when asked. The key keeps one cached picture per stream. */
export async function dwarfLiveFrame(telescopeId: string, camera: DwarfCamera, brighten: boolean): Promise<DwarfLiveFrame> {
  const frame = latestDwarfFrame(telescopeId, camera);
  if (!brighten || !frame.jpeg) return frame;
  return { jpeg: await brightenDwarfFrame(`${telescopeId}:${camera}`, frame.jpeg), error: null };
}
