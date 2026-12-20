import sharp from 'sharp';
import { renderPicture, sampleMedian, type LinearPicture } from '../liveStack/render.js';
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
  if (!reader) { reader = new RtspFrameReader(url); readers.set(url, reader); }
  const jpeg = reader.latest();
  return { jpeg, error: jpeg ? null : reader.error };
}

/** Width the brightened picture is drawn at: plenty for the page, and a third of the pixels of the 1920-wide video to stretch. */
const BRIGHTENED_WIDTH = 1280;
/** The last picture brightened per stream, so the twice-a-second asks between two new frames cost nothing. */
const brightened = new Map<string, { source: Buffer; out: Promise<Buffer> }>();

/**
 * The picture with its sky taken off and stretched, as the DWARFLAB app shows its stack (about 15% gray sky): the video itself is
 * the frame as shot, nearly black at night. The same autostretch as a Seestar's live stack (render.ts), from the 8-bit video frame:
 * the night sky holds only a few gray levels there, so the stretch shows the video's compression blocks as faint squares.
 */
export function brightenDwarfFrame(key: string, jpeg: Buffer): Promise<Buffer> {
  const cached = brightened.get(key);
  if (cached && cached.source === jpeg) return cached.out;
  const out = (async () => {
    const { data, info } = await sharp(jpeg).resize({ width: BRIGHTENED_WIDTH, withoutEnlargement: true }).removeAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    const n = info.width * info.height;
    const planes = [0, 1, 2].map(() => new Float32Array(n));
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) planes[c][i] = data[i * info.channels + (info.channels >= 3 ? c : 0)];
    for (const plane of planes) {
      const sky = sampleMedian(plane);
      for (let i = 0; i < n; i++) plane[i] -= sky;
    }
    const picture: LinearPicture = { width: info.width, height: info.height, planes };
    return renderPicture(picture, 'seestar', 0, 85);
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
