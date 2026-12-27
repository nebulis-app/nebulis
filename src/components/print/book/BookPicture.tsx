import type { CSSProperties } from 'react';
import { WHOLE_FRAME, type BookFrame } from '../../../lib/bookDesign';

/**
 * A picture filling the box around it, turned and cropped as its frame says (`fit="cover"`), or shown whole inside it
 * (`fit="contain"`). Sized from the box alone, so the same picture fills a sheet with a bleed and one without.
 *
 * `data-turned` and `data-fit` tell the resolution check how the picture's own pixels lie in the box (useSettled).
 */
export function BookPicture({ src, alt, frame = WHOLE_FRAME, fit = 'cover' }: { src: string; alt: string; frame?: BookFrame; fit?: 'cover' | 'contain' }) {
  const { x, y, zoom, turn } = frame;
  const side = turn === 90 || turn === 270;
  // The point asked for is on the picture as shown; the crop works on the picture before it is turned.
  const [u, v] = turn === 90 ? [y, 100 - x] : turn === 180 ? [100 - x, 100 - y] : turn === 270 ? [100 - y, x] : [x, y];
  const img: CSSProperties = {
    width: side ? '100cqh' : '100cqw',
    height: side ? '100cqw' : '100cqh',
    objectFit: fit,
    objectPosition: fit === 'cover' ? `${u}% ${v}%` : undefined,
    transform: `translate(-50%, -50%) rotate(${turn}deg)`,
  };
  return (
    <div className="absolute inset-0 overflow-hidden [container-type:size]">
      <div className="absolute inset-0" style={fit === 'cover' && zoom > 1 ? { transform: `scale(${zoom})`, transformOrigin: `${x}% ${y}%` } : undefined}>
        <img src={src} alt={alt} style={img} className="absolute left-1/2 top-1/2 max-w-none" data-turned={side || undefined} data-fit={fit} />
      </div>
    </div>
  );
}
