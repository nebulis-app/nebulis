import { useEffect, useState } from 'react';
import type { LibraryImage } from '../../lib/api/library';
import { FADE_MS, ZOOM_SLIDE_MAX_DIMENSION } from './galleryUtils';
import { KenBurnsMotion } from './KenBurnsSlide';
import { loadSlideFocus } from './slideFocus';
import type { SlideMotion } from './slideStyle';
import { ZoomOutMotion } from './ZoomOutMotion';
import type { FocusPoint } from './zoomOutPath';

/** How long a slide coming into view waits for its focus point. It is still barely faded in by then. */
const GRACE_MS = 600;

// Two of these are stacked; only one is visible (opacity 1) at a time. The crossfade lives here, outside the motion,
// so a slot that switches motion still fades.

interface SlideLayerProps {
  image: LibraryImage;
  opacity: 0 | 1;
  motion: SlideMotion;
  rotateCCW?: boolean;
}

export function SlideLayer({ image, opacity, motion, rotateCCW }: SlideLayerProps) {
  return (
    <div
      className="absolute inset-0 overflow-hidden"
      style={{ opacity, transition: `opacity ${FADE_MS}ms ease-in-out`, zIndex: opacity }}
    >
      {motion === 'zoomOut'
        ? <ZoomOutOrKenBurns key={image.path} image={image} active={opacity === 1} rotateCCW={rotateCCW} />
        : <KenBurnsMotion image={image} rotateCCW={rotateCCW} />}
    </div>
  );
}

/** Zoom out needs to know where the object is. Without that the slide drifts like any other. */
function ZoomOutOrKenBurns({ image, active, rotateCCW }: { image: LibraryImage; active: boolean; rotateCCW?: boolean }) {
  const [focus, setFocus] = useState<FocusPoint | null | undefined>(undefined);

  // A slide that has to start without the answer drifts, and keeps drifting: swapping mid-slide would jump.
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!active || focus !== undefined) return;
    const timer = setTimeout(() => setLate(true), GRACE_MS);
    return () => clearTimeout(timer);
  }, [active, focus]);

  useEffect(() => {
    let current = true;
    void loadSlideFocus(image.path).then(found => { if (current) setFocus(found); });
    return () => { current = false; };
  }, [image.path]);

  if (focus === undefined && !late) return null;
  return focus && !late
    ? <ZoomOutMotion image={image} focus={focus} active={active} rotateCCW={rotateCCW} />
    : <KenBurnsMotion image={image} rotateCCW={rotateCCW} maxDimension={ZOOM_SLIDE_MAX_DIMENSION} />;
}
