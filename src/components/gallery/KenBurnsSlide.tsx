import { useEffect, useRef } from 'react';
import type { LibraryImage } from '../../lib/api/library';
import { KB_MS, randomKenBurns, slideImageUrl } from './galleryUtils';

// Ken Burns restarts via double-RAF whenever `image.path` changes so we don't
// rely on the fragile getBoundingClientRect() forced-reflow trick.

interface KenBurnsMotionProps {
  image: LibraryImage;
  rotateCCW?: boolean;
  /** Longest side to ask the server for. */
  maxDimension?: number;
}

export function KenBurnsMotion({ image, rotateCCW, maxDimension }: KenBurnsMotionProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef(0);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    cancelAnimationFrame(rafRef.current);

    const { from, to } = randomKenBurns();

    // Frame 0: snap to start with no transition
    el.style.transition = 'none';
    el.style.transform = from;

    // Frame 1: browser has committed the snap; start the slow drift
    // Frame 2: ensures the transition fires in a fresh paint cycle
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = requestAnimationFrame(() => {
        if (!wrapRef.current) return;
        wrapRef.current.style.transition = `transform ${KB_MS}ms linear`;
        wrapRef.current.style.transform = to;
      });
    });

    return () => cancelAnimationFrame(rafRef.current);
  }, [image.path]);

  return (
    <div
      ref={wrapRef}
      className="absolute inset-0"
      style={{ willChange: 'transform', transformOrigin: 'center center' }}
    >
      <img
        src={slideImageUrl(image, maxDimension)}
        alt={image.objectName}
        draggable={false}
        className="absolute inset-0 w-full h-full object-cover select-none"
        style={rotateCCW ? { transform: 'rotate(-90deg)', transformOrigin: 'center center' } : undefined}
      />
    </div>
  );
}
