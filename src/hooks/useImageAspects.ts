import { useEffect, useState } from 'react';

/** Until a picture has loaded, a mosaic lays it out as an ordinary landscape frame. */
export const DEFAULT_ASPECT = 1.5;

const known = new Map<string, number>();

/**
 * The width-to-height ratio of each picture, in the same order, read by loading it once (the browser keeps the file, so
 * the page's own <img> costs nothing more). A picture not read yet, or one that fails to load, counts as 3:2.
 */
export function useImageAspects(urls: string[]): number[] {
  const [, setTick] = useState(0);
  const key = urls.join('\n');
  useEffect(() => {
    let live = true;
    for (const url of key ? key.split('\n') : []) {
      if (known.has(url)) continue;
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth > 0 && img.naturalHeight > 0) known.set(url, img.naturalWidth / img.naturalHeight);
        if (live) setTick(n => n + 1);
      };
      img.src = url;
    }
    return () => { live = false; };
  }, [key]);
  return urls.map(u => known.get(u) ?? DEFAULT_ASPECT);
}
