import { useEffect, useState } from 'react';
import type { SharedPicture } from '../../lib/pictureShareFacts';
import type { SharePicture } from '../../lib/pictureShareRender';

/** Long enough on the longest side for the preview; dragging and typing redraw from this and not from 20 megapixels. */
const SMALL = 1400;

export interface LoadedPicture {
  full: ImageBitmap;
  small: SharePicture;
  size: { width: number; height: number };
  /** The bytes it was decoded from, handed over as they are for a clean picture at full size. */
  blob: Blob;
}

async function decode(url: string, signal: AbortSignal): Promise<{ full: ImageBitmap; blob: Blob } | null> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    return { full: await createImageBitmap(blob), blob };
  } catch {
    // Not reachable, or a format this browser cannot decode: the next source may do.
    return null;
  }
}

function reduced(full: ImageBitmap): SharePicture {
  const k = SMALL / Math.max(full.width, full.height);
  if (k >= 1) return full;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(full.width * k));
  canvas.height = Math.max(1, Math.round(full.height * k));
  const ctx = canvas.getContext('2d');
  if (!ctx) return full;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(full, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** The first source that decodes. `failed` once none did. */
export function useSharedPicture(picture: SharedPicture): { loaded: LoadedPicture | null; failed: boolean } {
  const [state, setState] = useState<{ loaded: LoadedPicture | null; failed: boolean }>({ loaded: null, failed: false });
  const key = picture.sources.join('\n');
  useEffect(() => {
    const abort = new AbortController();
    let bitmap: ImageBitmap | null = null;
    void (async () => {
      for (const url of key.split('\n').filter(Boolean)) {
        const got = await decode(url, abort.signal);
        if (abort.signal.aborted) { got?.full.close(); return; }
        if (!got) continue;
        bitmap = got.full;
        setState({ loaded: { ...got, small: reduced(got.full), size: { width: got.full.width, height: got.full.height } }, failed: false });
        return;
      }
      setState({ loaded: null, failed: true });
    })();
    return () => { abort.abort(); bitmap?.close(); };
  }, [key]);
  return state;
}
