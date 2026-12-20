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
