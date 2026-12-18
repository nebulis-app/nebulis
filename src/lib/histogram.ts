/** The red, green and blue spread of a picture's brightness, for the processing page. */

export const BINS = 128;

export interface Histogram {
  channels: [number[], number[], number[]];
  /** Share of pixels, 0 to 1, with a channel at full black or full white. */
  clipped: number;
}

export function histogramOf(rgba: Uint8ClampedArray): Histogram {
  const channels: Histogram['channels'] = [new Array<number>(BINS).fill(0), new Array<number>(BINS).fill(0), new Array<number>(BINS).fill(0)];
  let clipped = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    for (let c = 0; c < 3; c++) channels[c as 0 | 1 | 2][rgba[i + c] >> 1]++;
    if (rgba[i] === 255 || rgba[i + 1] === 255 || rgba[i + 2] === 255 || (rgba[i] === 0 && rgba[i + 1] === 0 && rgba[i + 2] === 0)) clipped++;
  }
  return { channels, clipped: rgba.length ? clipped / (rgba.length / 4) : 0 };
}

/** The pixels of a JPEG, at most `widest` across. */
export async function pixelsOfBlob(blob: Blob, widest: number): Promise<Uint8ClampedArray | null> {
  if (typeof createImageBitmap !== 'function') return null;
  const picture = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(widest, picture.width);
  canvas.height = Math.max(1, Math.round((picture.height * canvas.width) / picture.width));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  return context.getImageData(0, 0, canvas.width, canvas.height).data;
}

/** Read at a reduced size: the shape of a histogram does not need every pixel. */
export async function histogramOfBlob(blob: Blob): Promise<Histogram | null> {
  const pixels = await pixelsOfBlob(blob, 400);
  return pixels && histogramOf(pixels);
}
