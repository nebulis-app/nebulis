import { useState } from 'react';
import { Crosshair } from 'lucide-react';
import type { PlannerTarget } from '../../lib/api/planner';
import { getLibraryObjectThumbnailUrl } from '../../lib/api/library';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';

/** A target's square picture: yours when you have imaged it, otherwise the catalog's. */
export function TargetThumb({ target, size = 34, drawn = size }: {
  target: PlannerTarget;
  /** The picture asked for, and its size on screen unless `drawn` gives a CSS length. */
  size?: number;
  drawn?: number | string;
}) {
  const src = target.libraryObjectId
    ? getLibraryObjectThumbnailUrl(target.libraryObjectId, size * 2, size * 2)
    : getCatalogThumbnailUrl(target.id, target.majorAxisArcmin);
  // The address that failed, not a flag, so a different target gets its own try.
  const [failed, setFailed] = useState<string | null>(null);

  if (failed !== src) {
    return <img src={src} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(src)} className="shrink-0 rounded-lg border border-slate-800 object-cover" style={{ width: drawn, height: drawn }} />;
  }
  return (
    <span className="grid shrink-0 place-items-center rounded-lg border border-slate-800 bg-slate-800/50 text-slate-500" style={{ width: drawn, height: drawn }}>
      <Crosshair className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}
