import sharp from 'sharp';
import { applyStretch, computeAutoStretch } from '../mtfStretch.js';

/** How bright the sky background is drawn. `seestar` matches the Seestar app (about 15% gray); `brighter` is the usual autostretch (25%). */
export type Brightness = 'darker' | 'seestar' | 'brighter';

export const BRIGHTNESS_TARGET: Record<Brightness, number> = { darker: 0.1, seestar: 0.15, brighter: 0.25 };
export const DEFAULT_BRIGHTNESS: Brightness = 'seestar';

export const isBrightness = (value: unknown): value is Brightness => typeof value === 'string' && value in BRIGHTNESS_TARGET;

/** Three linear color planes with each channel's sky already taken off, ready to be stretched any number of times. */
export interface LinearPicture {
  width: number;
  height: number;
  planes: Float32Array[];
}

/** The middle value of a sample of the plane (every 17th pixel): the sky, which stars barely move. */
export function sampleMedian(plane: Float32Array): number {
  const sample: number[] = [];
  for (let i = 0; i < plane.length; i += 17) sample.push(plane[i]);
  sample.sort((p, q) => p - q);
  return sample[sample.length >> 1] ?? 0;
}

/**
 * A scope's own 16-bit stack as linear color planes, averaged 2 x 2 on the way (a quarter of the pixels to hold and stretch, and
 * the scope's frames are not sharper than that), so a 2160 x 3840 picture comes out 1080 x 1920. Each channel's sky is taken off so
 * the one stretch used later sees the same black in all three.
 */
export function prepareScopePicture(raw: Buffer, width: number, height: number, channels: 3 | 1): LinearPicture {
  const ow = width >> 1;
  const oh = height >> 1;
  const planes = [0, 1, 2].map(() => new Float32Array(ow * oh));
  const at = (x: number, y: number, c: number): number => raw.readUInt16LE(((y * width + x) * channels + (channels === 3 ? c : 0)) * 2);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      const o = y * ow + x;
      for (let c = 0; c < 3; c++) {
        planes[c][o] = (at(2 * x, 2 * y, c) + at(2 * x + 1, 2 * y, c) + at(2 * x, 2 * y + 1, c) + at(2 * x + 1, 2 * y + 1, c)) * 0.25;
      }
    }
  }
  for (const plane of planes) {
    const sky = sampleMedian(plane);
    for (let i = 0; i < plane.length; i++) plane[i] -= sky;
  }
  return { width: ow, height: oh, planes };
}

/** How many pixels to stretch before letting the event loop breathe. A whole frame is a few hundred milliseconds of work. */
const YIELD_EVERY = 262_144;
const breathe = (): Promise<void> => new Promise(resolve => setImmediate(resolve));

/**
 * A linear picture as a stretched JPEG no wider than `maxWidth` (0 for full size). One stretch serves all three channels, so colors
 * stay in proportion. The pixel loops yield every quarter-million pixels: the total work is the same, but a brightness change or a
 * status poll is not held behind a whole two-megapixel frame.
 */
export async function renderPicture(picture: LinearPicture, brightness: Brightness, maxWidth: number, quality = 88): Promise<Buffer> {
  const { width, height, planes } = picture;
  const n = width * height;
  const lum = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lum[i] = (planes[0][i] + planes[1][i] + planes[2][i]) / 3;
    if (i > 0 && i % YIELD_EVERY === 0) await breathe();
  }
  const stretch = computeAutoStretch(lum, 8, BRIGHTNESS_TARGET[brightness]);
  const rgb = Buffer.alloc(n * 3);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      rgb[i * 3 + c] = Math.max(0, Math.min(255, Math.round(applyStretch(planes[c][i], stretch) * 255)));
    }
    if (i > 0 && i % YIELD_EVERY === 0) await breathe();
  }
  let image = sharp(rgb, { raw: { width, height, channels: 3 } });
  if (maxWidth > 0 && width > maxWidth) image = image.resize({ width: maxWidth });
  return image.jpeg({ quality }).toBuffer();
}
