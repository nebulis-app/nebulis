import { useState } from 'react';
import type { Recipe, Region } from '../../lib/api/imageEdits';
import { usePreview } from './usePreview';

/** The part of a zoomed picture that is on screen, drawn again in full detail. The last one stays until the next arrives. */
export function useSharpTile(imageId: string, recipe: Recipe, region: Region | undefined, size: number, startTools: boolean, keepOld = false) {
  const tile = usePreview(imageId, recipe, size, { region, enabled: !!region, startTools });
  const key = JSON.stringify([recipe, startTools]);
  const [shown, setShown] = useState<{ blob: Blob; region: Region; key: string } | null>(null);
  if (region && tile.current && shown?.blob !== tile.current) setShown({ blob: tile.current, region, key });
  // Over the whole picture, a tile of an earlier recipe would show the old processing on top of the new. Alone, as in the
  // magnifier, it is better than a blank while the next is drawn.
  return region && (keepOld || shown?.key === key) ? shown : null;
}
