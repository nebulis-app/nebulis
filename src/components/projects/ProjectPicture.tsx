import { useState } from 'react';
import { FolderKanban } from 'lucide-react';
import { getLibraryObjectThumbnailUrl } from '../../lib/api/library';

/** The project's own picture, else the object's, else an icon. Fills its box. */
export function ProjectPicture({ objectId, pictureUrl, className }: { objectId: string; pictureUrl: string | null; className: string }) {
  const [failed, setFailed] = useState<string[]>([]);
  // The route fits the picture inside this box, so a wide, short one would leave a portrait picture tiny.
  const src = [pictureUrl, getLibraryObjectThumbnailUrl(objectId, 1200, 1200)].find((u): u is string => !!u && !failed.includes(u));
  return (
    <div className={`flex items-center justify-center overflow-hidden ${className}`}>
      {src
        ? <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(f => [...f, src])} />
        : <FolderKanban className="h-8 w-8 text-slate-500" aria-hidden="true" />}
    </div>
  );
}
