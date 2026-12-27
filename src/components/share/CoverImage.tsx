import { useState, type ReactNode } from 'react';

/** A card's cover picture. A file that is gone, as after a folder was moved, leaves the card's own icon instead of the browser's broken one. */
export function CoverImage({ src, fallback }: { src: string | null; fallback: ReactNode }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) return fallback;
  return <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setFailed(src)} />;
}
