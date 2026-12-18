import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LibraryImage } from '../../lib/api/library';
import { FADE_MS, ZOOM_TOTAL_MS, ZOOM_SLIDE_MAX_DIMENSION, slideImageUrl } from './galleryUtils';
import { coverSize, rotateFocusCCW, toKeyframes, zoomOutPath, type FocusPoint, type Size } from './zoomOutPath';

/** Still moving while the next slide fades in over it. */
const DURATION_MS = ZOOM_TOTAL_MS + FADE_MS;

interface ZoomOutMotionProps {
  image: LibraryImage;
  focus: FocusPoint;
  /** On screen. While false the opening frame is held, so a slide loaded early has not already played. */
  active: boolean;
  rotateCCW?: boolean;
}

const windowSize = (): Size => ({ w: window.innerWidth, h: window.innerHeight });

export function ZoomOutMotion({ image, focus, active, rotateCCW }: ZoomOutMotionProps) {
  const ref = useRef<HTMLDivElement>(null);
  const animationRef = useRef<Animation | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [screen, setScreen] = useState(windowSize);

  useEffect(() => {
    const onResize = () => setScreen(windowSize());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const picture = natural && rotateCCW ? { w: natural.h, h: natural.w } : natural;
  const base = picture ? coverSize(screen, picture) : null;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !natural) return;
    const shown = rotateCCW ? { w: natural.h, h: natural.w } : natural;
    const point = rotateCCW ? rotateFocusCCW(focus, natural) : focus;
    const animation = el.animate(toKeyframes(screen, zoomOutPath(screen, shown, point)), {
      duration: DURATION_MS, easing: 'linear', fill: 'both',
    });
    // Replaced only once the new one exists, so a resize never shows an untransformed frame.
    animationRef.current?.cancel();
    animationRef.current = animation;
    if (startedAtRef.current == null) animation.pause();
    else animation.currentTime = performance.now() - startedAtRef.current;
  }, [natural, screen, focus, rotateCCW]);

  // Coming into view starts the motion from the top. Going out of view does nothing, so it runs on under the crossfade.
  useLayoutEffect(() => {
    const animation = animationRef.current;
    if (!active || !animation) return;
    startedAtRef.current = performance.now();
    animation.currentTime = 0;
    animation.play();
  }, [active, natural]);
  useEffect(() => () => animationRef.current?.cancel(), []);

  return (
    <div
      ref={ref}
      className="absolute left-0 top-0 select-none"
      style={{
        width: base?.w, height: base?.h, transformOrigin: '0 0', willChange: 'transform',
        visibility: base ? 'visible' : 'hidden',
      }}
    >
      <img
        src={slideImageUrl(image, ZOOM_SLIDE_MAX_DIMENSION)}
        alt={image.objectName}
        draggable={false}
        onLoad={e => setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        className="absolute left-1/2 top-1/2 max-w-none select-none"
        style={base ? {
          width: rotateCCW ? base.h : base.w,
          height: rotateCCW ? base.w : base.h,
          transform: `translate(-50%, -50%)${rotateCCW ? ' rotate(-90deg)' : ''}`,
        } : undefined}
      />
    </div>
  );
}
