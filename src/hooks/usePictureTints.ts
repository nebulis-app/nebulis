import { useEffect, useState } from 'react';

const known = new Map<string, string | null>();
const SIDE = 32;

/**
 * A page color from a picture's own sky: the average of its darker pixels (not the darkest, which are often a stacking
 * border), brought to one depth so pages from different pictures sit together, with a hint of the sky's color left.
 */
export function skyTint(rgba: Uint8ClampedArray): string {
  const px: [number, number, number, number][] = [];
  for (let i = 0; i < rgba.length; i += 4) px.push([rgba[i], rgba[i + 1], rgba[i + 2], rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114]);
  px.sort((a, b) => a[3] - b[3]);
  const sky = px.slice(Math.floor(px.length * 0.1), Math.max(1, Math.floor(px.length * 0.4)));
  const mean = [0, 1, 2].map(c => sky.reduce((s, p) => s + p[c], 0) / Math.max(1, sky.length));
  const gray = (mean[0] + mean[1] + mean[2]) / 3;
  if (gray < 1) return 'rgb(17 16 18)';
  return `rgb(${mean.map(v => Math.round(17 * Math.min(1.45, Math.max(0.75, 1 + (v / gray - 1) * 0.7)))).join(' ')})`;
}

/** The sky color of each picture, by its address. Missing until read, and for a picture that cannot be. */
export function usePictureTints(urls: string[]): Map<string, string> {
  const [, tick] = useState(0);
  const key = [...new Set(urls)].join('\n');
  useEffect(() => {
    let live = true;
    for (const url of key ? key.split('\n') : []) {
      if (known.has(url)) continue;
      known.set(url, null);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = SIDE;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, SIDE, SIDE);
          known.set(url, skyTint(ctx.getImageData(0, 0, SIDE, SIDE).data));
          if (live) tick(n => n + 1);
        } catch { /* the page keeps the plain dark */ }
      };
      img.onerror = () => known.delete(url);
      img.src = url;
    }
    return () => { live = false; };
  }, [key]);
  return new Map((key ? key.split('\n') : []).flatMap(u => { const c = known.get(u); return c ? [[u, c] as const] : []; }));
}
