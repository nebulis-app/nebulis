/**
 * The Adjust step's Auto, measured on the finished picture with Adjust left alone. It gives a little more contrast and color.
 * Brightness stays where it is, since Stretch sets how bright the sky is.
 */
import type { Recipe } from './api/imageEdits';

/** The color a galaxy and its stars are brought up to, and the most the sky's color grain may reach. Both of 0 to 1. */
const COLOR = 0.14;
const GRAIN = 0.1;
const MOST_SATURATION = 1.3;
const MOST_CONTRAST = 0.1;
/** The most of the sky's brightness that contrast may take away. */
const SKY_LOSS = 0.2;

const step = (v: number) => Math.round(v * 50) / 50;
const within = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const at = (sorted: Float32Array | number[], share: number) => sorted.length ? sorted[Math.floor(share * (sorted.length - 1))] : 0;

export function finishedAdjust(rgba: Uint8ClampedArray, color: boolean): Pick<Recipe['adjust'], 'brightness' | 'contrast' | 'saturation'> {
  const count = rgba.length / 4;
  const luma = new Float32Array(count), chroma = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const r = rgba[i * 4] / 255, g = rgba[i * 4 + 1] / 255, b = rgba[i * 4 + 2] / 255;
    luma[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    chroma[i] = Math.max(r, g, b) - Math.min(r, g, b);
  }
  const sorted = Float32Array.from(luma).sort();
  const sky = at(sorted, 0.5);
  const noise = Math.max(1 / 255, at(Float32Array.from(luma, v => Math.abs(v - sky)).sort(), 0.5));

  // Contrast turns around the middle gray, so it darkens a dark sky: no more than the sky can spare, and less for bright highlights.
  const spare = sky < 0.5 ? (SKY_LOSS * sky) / (0.8 * (0.5 - sky)) : MOST_CONTRAST;
  const contrast = step(within(Math.min(spare, (0.75 - at(sorted, 0.99)) * 0.4), 0, MOST_CONTRAST));
  const brightness = 0;

  if (!color) return { brightness, contrast, saturation: 1 };
  const object: number[] = [], background: number[] = [];
  for (let i = 0; i < count; i++) {
    // Clipped stars have no color left to measure.
    if (luma[i] > sky + 5 * noise && luma[i] < 0.97) object.push(chroma[i]);
    else if (Math.abs(luma[i] - sky) < 2 * noise) background.push(chroma[i]);
  }
  const median = (values: number[]) => at(values.sort((a, b) => a - b), 0.5);
  const most = Math.min(MOST_SATURATION, GRAIN / Math.max(0.01, median(background)));
  const saturation = object.length ? step(within(COLOR / Math.max(0.01, median(object)), 1, Math.max(1, most))) : 1;
  return { brightness, contrast, saturation };
}
